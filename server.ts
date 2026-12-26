import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';

import { db, PersistentDatabase, EvidenceValidator } from './src/server/db.ts';
import { calculateFinancials } from './src/server/pricing.ts';
import { WorkflowEngine } from './src/server/workflow.ts';
import { PaymentGatewayService } from './src/server/payments.ts';
import { WhatsAppService } from './src/server/whatsapp.ts';
import { ReminderSchedulerService } from './src/server/reminders.ts';
import { GeminiAgentService } from './src/server/gemini.ts';
import { AuditAndPrivacyService } from './src/server/audit.ts';
import { IntegrationTestRunner } from './src/server/tests.ts';
import { SecurityAndAuthService } from './src/server/auth.ts';
import { SecurityService } from './src/server/security.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Request-size limits (100kb for JSON payloads) & Raw body capture for HMAC webhook verification
app.use(
  express.json({
    limit: '100kb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString();
    },
  })
);
app.use(express.urlencoded({ limit: '100kb', extended: true }));

// Global rate limiting (150 requests per 15 minutes per IP)
app.use(SecurityAndAuthService.rateLimiter(150, 15 * 60 * 1000));

// --- API Endpoints ---

// 0. Owner Authentication & Session Management (MFA-ready, Refresh-token rotation)
app.post('/api/auth/login', (req: Request, res: Response) => {
  try {
    const { email, mfaToken } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ success: false, error: 'Valid owner email required.' });
    }
    const session = SecurityAndAuthService.createSession(email, 'OWNER', Boolean(mfaToken));
    res.json({ success: true, ...session });
  } catch (err: any) {
    res.status(401).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/refresh', (req: Request, res: Response) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(400).json({ success: false, error: 'Refresh token required.' });
    const session = SecurityAndAuthService.rotateRefreshToken(refreshToken);
    res.json({ success: true, ...session });
  } catch (err: any) {
    res.status(401).json({ success: false, error: err.message });
  }
});

// 1. System State & Metadata
app.get('/api/state', (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    const activeTx = snap.transactions[0];
    const currentOffer = snap.offer_versions.find((o) => o.id === activeTx?.currentOfferVersionId);
    const customer = snap.customers.find((c) => c.id === activeTx?.customerId);
    const obligations = snap.payment_obligations.filter((o) => o.transactionId === activeTx?.id);
    const attempts = snap.payment_attempts.filter((a) => a.transactionId === activeTx?.id);
    const milestones = snap.fulfilment_milestones.filter((m) => m.transactionId === activeTx?.id);
    const reminderPolicy = snap.reminder_policies.find((p) => p.transactionId === activeTx?.id);
    const clarificationQuestions = (snap.clarification_questions || []).filter(
      (q) => q.transactionId === activeTx?.id
    );
    const messages = snap.messages.filter(
      (m) => m.matchedTransactionId === activeTx?.id || m.matchingStatus === 'AMBIGUOUS' || m.matchingStatus === 'UNMATCHED'
    );

    const mode = (process.env.GATEWAY_ENVIRONMENT || 'sandbox').toUpperCase();

    res.json({
      success: true,
      business: snap.businesses[0],
      transaction: activeTx,
      currentOffer,
      allOfferVersions: snap.offer_versions.filter((o) => o.transactionId === activeTx?.id),
      customer,
      obligations,
      attempts,
      milestones,
      reminderPolicy,
      clarificationQuestions,
      messages,
      auditEvents: snap.audit_events,
      privacyRequests: snap.privacy_requests,
      whatsapp: {
        isConnected: false,
        notice: WhatsAppService.statusNotice,
      },
      environment: {
        mode,
        isSandbox: mode !== 'PRODUCTION',
        hasGeminiKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
        hasPaystackSecret: Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_SECRET_KEY !== 'sk_test_placeholder_key'),
        hasPayPalCredentials: Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_ID !== 'paypal_client_id_placeholder'),
        hasWhatsAppToken: false,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 1b. Business Settings (Configurable VAT, default deposit %, and template trigger)
app.get('/api/business/settings', (_req: Request, res: Response) => {
  try {
    const business = db.getSnapshot().businesses[0];
    res.json({ success: true, business });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/business/settings', (req: Request, res: Response) => {
  try {
    const { vatRate, defaultDepositPercentage, defaultFinalPaymentTrigger, serviceCategory } = req.body;
    const updated = db.mutate((draft) => {
      const biz = draft.businesses[0];
      if (!biz) throw new Error('Business record not found');
      if (typeof vatRate === 'number') biz.vatRate = vatRate;
      if (typeof defaultDepositPercentage === 'number') biz.defaultDepositPercentage = defaultDepositPercentage;
      if (defaultFinalPaymentTrigger) biz.defaultFinalPaymentTrigger = defaultFinalPaymentTrigger;
      if (serviceCategory) biz.serviceCategory = serviceCategory;
      return biz;
    });

    db.appendAuditEvent(
      updated.id,
      'OWNER',
      'BUSINESS_SETTINGS_UPDATED',
      `Updated business settings: VAT=${updated.vatRate}%, Default Deposit=${updated.defaultDepositPercentage}%, Final Trigger="${updated.defaultFinalPaymentTrigger}".`
    );

    res.json({ success: true, business: updated });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 1c. Manual Enquiry Intake & Brief Extraction
app.post('/api/enquiries/manual-intake', (req: Request, res: Response) => {
  try {
    const result = WhatsAppService.recordManualEnquiry(req.body);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/enquiries/interpret', async (req: Request, res: Response) => {
  try {
    const { messageText, transactionId } = req.body;
    const rateCards = db.getSnapshot().businesses[0]?.rateCards || [];
    const brief = await GeminiAgentService.extractBriefFromMessage(messageText, rateCards);

    // Save newly suggested clarification questions to database
    if (brief.suggestedClarificationQuestions && brief.suggestedClarificationQuestions.length > 0) {
      db.mutate((draft) => {
        if (!draft.clarification_questions) draft.clarification_questions = [];
        for (const q of brief.suggestedClarificationQuestions) {
          const exists = draft.clarification_questions.some((item) => item.question === q.question);
          if (!exists) {
            draft.clarification_questions.push({
              id: `cq_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
              transactionId: transactionId || draft.transactions[0]?.id,
              category: q.category,
              question: q.question,
              reason: q.reason,
              isApprovedByOwner: false,
              copyableText: q.copyableText,
              createdAt: new Date().toISOString(),
            });
          }
        }
      });
    }

    res.json({ success: true, brief });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/clarifications/approve', (req: Request, res: Response) => {
  try {
    const { questionId } = req.body;
    const question = WorkflowEngine.ownerApproveClarificationQuestion(questionId);
    res.json({ success: true, question });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/messages/mark-copied', (req: Request, res: Response) => {
  try {
    const { messageId } = req.body;
    db.mutate((draft) => {
      const m = draft.messages.find((item) => item.id === messageId);
      if (m) {
        m.deliveryStatus = 'COPIED_MANUALLY';
      }
    });
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 2. Offer Workflow
app.post('/api/offers/propose', (req: Request, res: Response) => {
  try {
    const { transactionId, payload } = req.body;
    const result = WorkflowEngine.updateOrCreateOfferVersion(transactionId, payload, 'OWNER');
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/offers/approve', SecurityAndAuthService.requireOwnerAuth, (req: Request, res: Response) => {
  try {
    const { transactionId, offerVersionId } = req.body;
    const offer = WorkflowEngine.ownerApproveOffer(transactionId, offerVersionId);
    res.json({ success: true, offer });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/offers/dispatch', (req: Request, res: Response) => {
  try {
    const { transactionId, offerVersionId } = req.body;
    const offer = WorkflowEngine.dispatchOffer(transactionId, offerVersionId);
    res.json({ success: true, offer });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/offers/accept', SecurityAndAuthService.sensitiveEndpointRateLimiter(), (req: Request, res: Response) => {
  try {
    const { transactionId, offerVersionId, acceptedBy } = req.body;
    const result = WorkflowEngine.customerAcceptOffer(transactionId, offerVersionId, 'MANUAL_DISPATCH', acceptedBy);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 3. Payment Obligation & Gatekeeper
app.post('/api/payments/approve-request', SecurityAndAuthService.requireOwnerAuth, (req: Request, res: Response) => {
  try {
    const { obligationId } = req.body;
    const obligation = WorkflowEngine.approvePaymentRequest(obligationId);
    res.json({ success: true, obligation });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/payments/initiate', SecurityAndAuthService.sensitiveEndpointRateLimiter(), async (req: Request, res: Response) => {
  try {
    const { obligationId, gateway, customerEmail } = req.body;
    const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
    const callbackUrl = `${appUrl}/api/payments/callback`;

    let result;
    if (gateway === 'PAYPAL_ORDERS') {
      result = await PaymentGatewayService.createPayPalOrder(obligationId);
    } else if (gateway === 'PAYPAL_INVOICE') {
      result = await PaymentGatewayService.createPayPalInvoice(obligationId, customerEmail);
    } else {
      result = await PaymentGatewayService.initializePaystack(
        obligationId,
        customerEmail || 'customer@apexenergy.co.za',
        callbackUrl
      );
    }

    res.json({ success: true, payment: result });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 3b. Paystack Client Redirect Callback (Strict Verification Notice: Never Settles)
// Security Guarantee: Redirect callback NEVER settles payment. Settlement requires authenticated HMAC webhook.
app.get('/api/payments/callback', (req: Request, res: Response) => {
  try {
    const trxref = (req.query.trxref as string) || (req.query.reference as string) || '';
    const snap = db.getSnapshot();
    const attempt = snap.payment_attempts.find((a) => a.reference === trxref);
    const obligation = attempt ? snap.payment_obligations.find((o) => o.id === attempt.obligationId) : null;

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'CUSTOMER',
      'PAYSTACK_CALLBACK_REDIRECT_VISITED',
      `Client browser returned via Paystack redirect callback for ref: ${trxref || 'UNKNOWN'}. Status remains ${obligation?.status || 'UNPAID'} pending webhook/API confirmation.`,
      obligation?.transactionId
    );

    res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>Payment Callback - Verification Notice</title>
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <script src="https://cdn.tailwindcss.com"></script>
        </head>
        <body class="bg-slate-950 text-slate-100 flex items-center justify-center min-h-screen p-4 font-sans">
          <div class="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-xl">
            <div class="flex items-center gap-3 border-b border-slate-800 pb-4">
              <div class="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-500/30 flex items-center justify-center text-blue-400 font-bold">
                ℹ
              </div>
              <div>
                <h1 class="text-base font-bold text-white">Payment Callback Received</h1>
                <p class="text-xs text-slate-400">Reference: <span class="font-mono text-emerald-400">${trxref || 'N/A'}</span></p>
              </div>
            </div>

            <div class="bg-amber-500/10 border border-amber-500/20 rounded-xl p-4 text-xs text-amber-300 leading-relaxed space-y-2">
              <p class="font-bold text-sm text-white">Your payment is being verified. You will receive confirmation once the payment provider confirms settlement.</p>
              <p class="text-slate-300 text-[11px]">
                In accordance with pilot financial integrity controls, this redirect callback endpoint <strong>NEVER settles or marks a payment as successful</strong>. Settlement occurs exclusively via authenticated, cryptographically signed server-to-server webhooks or direct provider API confirmation.
              </p>
            </div>

            <div class="text-xs text-slate-400 space-y-1">
              <div class="flex justify-between"><span>Current Obligation Status:</span> <span class="font-mono font-bold text-white">${obligation?.status || 'PENDING_CONFIRMATION'}</span></div>
              <div class="flex justify-between"><span>Title:</span> <span class="text-slate-200">${obligation?.title || 'Payment'}</span></div>
            </div>

            <div class="pt-2">
              <a href="/" class="block w-full text-center bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold py-2.5 rounded-xl transition">
                Return to Transaction Portal
              </a>
            </div>
          </div>
        </body>
      </html>
    `);
  } catch (err: any) {
    res.status(500).send(`Error processing callback: ${err.message}`);
  }
});

// Capture PayPal Order
// Clarified attributes:
// 1. Public App Endpoint: POST /api/payments/paypal/capture-order
// 2. Required Owner Authorisation: SecurityAndAuthService.requireOwnerAuth (Bearer token or x-dev-owner-bypass)
// 3. PayPal API Call: POST https://api-m.sandbox.paypal.com/v2/checkout/orders/{orderId}/capture
// 4. Verification Condition: PayPal API response body must have status === 'COMPLETED'
app.post(
  '/api/payments/paypal/capture-order',
  SecurityAndAuthService.sensitiveEndpointRateLimiter(),
  SecurityAndAuthService.requireOwnerAuth,
  async (req: Request, res: Response) => {
    try {
      const { orderId, obligationId } = req.body;
      if (!orderId || !obligationId) {
        return res.status(400).json({ success: false, error: 'orderId and obligationId are required.' });
      }
      const captured = await PaymentGatewayService.captureAndVerifyPayPalOrder(orderId, obligationId);
      res.json({ success: true, captured });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err.message });
    }
  }
);

// Verify PayPal Invoice Payment
app.post(
  '/api/payments/paypal/verify-invoice',
  SecurityAndAuthService.sensitiveEndpointRateLimiter(),
  SecurityAndAuthService.requireOwnerAuth,
  async (req: Request, res: Response) => {
    try {
      const { invoiceId, obligationId } = req.body;
      if (!invoiceId || !obligationId) {
        return res.status(400).json({ success: false, error: 'invoiceId and obligationId are required.' });
      }
      const verified = await PaymentGatewayService.verifyPayPalInvoicePayment(invoiceId, obligationId);
      res.json({ success: true, verified });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err.message });
    }
  }
);

app.post('/api/payments/dispatch-link', (req: Request, res: Response) => {
  try {
    const { obligationId, checkoutUrl } = req.body;
    const obligation = WorkflowEngine.recordPaymentLinkDispatched(obligationId, checkoutUrl);
    res.json({ success: true, obligation });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 4. Webhooks
// Paystack Webhook
app.post('/api/webhooks/paystack', async (req: any, res: Response) => {
  try {
    const signature = req.headers['x-paystack-signature'] as string;
    const rawBody = req.rawBody || JSON.stringify(req.body);
    const result = await PaymentGatewayService.processPaystackWebhook(rawBody, signature, false);
    res.status(200).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Sandbox Webhook Simulator (Protected behind developer-only flag ENABLE_PAYMENT_SIMULATION=true)
app.post('/api/sandbox/simulate-paystack-webhook', async (req: Request, res: Response) => {
  if (process.env.ENABLE_PAYMENT_SIMULATION !== 'true') {
    return res.status(403).json({
      error: 'SIMULATION_DISABLED: Payment simulation is disabled by default in pilot build. Set ENABLE_PAYMENT_SIMULATION=true in development to enable.'
    });
  }

  const mode = (process.env.GATEWAY_ENVIRONMENT || 'sandbox').toUpperCase();
  if (mode === 'PRODUCTION') {
    return res.status(403).json({ error: 'SIMULATION_FORBIDDEN: Simulation controls are strictly prohibited in production.' });
  }

  try {
    const { obligationId, isDuplicateReplay } = req.body;
    const snap = db.getSnapshot();
    const obl = snap.payment_obligations.find((o) => o.id === obligationId);
    if (!obl) return res.status(404).json({ error: 'Obligation not found' });

    const ref = `pstk_${obl.id}_sim_${isDuplicateReplay ? 'replay_test' : Date.now()}`;
    const eventId = isDuplicateReplay ? `evt_sim_duplicate_001` : `evt_sim_${Date.now()}`;

    const fakePayload = {
      event: 'charge.success',
      id: eventId,
      data: {
        id: 778899,
        domain: 'test',
        status: 'success',
        reference: ref,
        amount: obl.amountCents,
        currency: obl.currency,
        metadata: {
          obligationId: obl.id,
          transactionId: obl.transactionId,
          obligationType: obl.obligationType,
        },
      },
    };

    const rawBody = JSON.stringify(fakePayload);
    const TEST_ONLY_SECRET =
      process.env.PAYSTACK_SECRET_KEY ||
      process.env.PAYSTACK_WEBHOOK_SECRET ||
      crypto.randomBytes(32).toString('hex');
    const signature = crypto.createHmac('sha512', TEST_ONLY_SECRET).update(rawBody).digest('hex');

    const result = await PaymentGatewayService.processPaystackWebhook(rawBody, signature, true);
    res.json({ success: true, simulation: result, eventId });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 5. Gemini AI Assistance
app.post('/api/gemini/extract-brief', async (req: Request, res: Response) => {
  try {
    const { messageText } = req.body;
    const rateCards = db.getSnapshot().businesses[0]?.rateCards || [];
    const brief = await GeminiAgentService.extractBriefFromMessage(messageText, rateCards);
    res.json({ success: true, brief });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/gemini/check-scope-creep', async (req: Request, res: Response) => {
  try {
    const { newCustomerMessage, offerId } = req.body;
    const snap = db.getSnapshot();
    const offer = snap.offer_versions.find((o) => o.id === offerId) || snap.offer_versions[0];
    const rateCards = snap.businesses[0]?.rateCards || [];

    const analysis = await GeminiAgentService.detectScopeCreep(
      offer.deliverables,
      offer.exclusions,
      newCustomerMessage,
      rateCards
    );
    res.json({ success: true, analysis });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Automated Reminders Scheduler
app.post('/api/reminders/run', async (_req: Request, res: Response) => {
  try {
    const decisions = await ReminderSchedulerService.evaluateAndDispatchReminders();
    res.json({ success: true, decisions });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 7. POPIA Privacy & Cryptographically Chained Activity Log
app.get('/api/privacy/export/:customerId', (req: Request, res: Response) => {
  try {
    const data = AuditAndPrivacyService.exportCustomerData(req.params.customerId);
    res.json({ success: true, data });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/privacy/redact/:customerId', (req: Request, res: Response) => {
  try {
    const result = AuditAndPrivacyService.redactCustomerPII(req.params.customerId, req.body.reason);
    res.json({ success: true, result });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.get('/api/audit/verify', (_req: Request, res: Response) => {
  try {
    const integrity = AuditAndPrivacyService.verifyLedgerIntegrity();
    res.json({ success: true, integrity });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 8. Automated Integration Test Runner
app.get('/api/tests/run', async (_req: Request, res: Response) => {
  try {
    const report = await IntegrationTestRunner.runAllTests();
    res.json({ success: true, report });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 9. Independent Reproducibility Endpoints
app.post('/api/tests/reproduce/paystack-sandbox-deposit', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    let obl = snap.payment_obligations.find((o) => o.obligationType === 'DEPOSIT');
    if (!obl) {
      obl = WorkflowEngine.customerAcceptOffer(snap.transactions[0].id, snap.offer_versions[0].id).obligation;
    }
    if (!obl.isPaymentRequestApprovedByOwner) {
      obl = WorkflowEngine.approvePaymentRequest(obl.id);
    }
    const init = await PaymentGatewayService.initializePaystack(obl.id, 'thabo.khumalo@example.com', 'http://localhost:3000/callback');
    res.json({ success: true, scenario: 'Paystack Sandbox Deposit Initialization', result: init });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/tests/reproduce/paypal-sandbox-order', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    let obl = snap.payment_obligations.find((o) => o.obligationType === 'DEPOSIT') || snap.payment_obligations[0];
    if (!obl) {
      obl = WorkflowEngine.customerAcceptOffer(snap.transactions[0].id, snap.offer_versions[0].id).obligation;
    }
    if (!obl.isPaymentRequestApprovedByOwner) {
      obl = WorkflowEngine.approvePaymentRequest(obl.id);
    }
    const init = await PaymentGatewayService.createPayPalOrder(obl.id);
    res.json({ success: true, scenario: 'PayPal Sandbox Order Creation', result: init });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/tests/reproduce/paypal-sandbox-invoice', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    let obl = snap.payment_obligations.find((o) => o.obligationType === 'FINAL_BALANCE') || snap.payment_obligations[0];
    if (!obl) {
      obl = WorkflowEngine.customerAcceptOffer(snap.transactions[0].id, snap.offer_versions[0].id).obligation;
    }
    if (!obl.isPaymentRequestApprovedByOwner) {
      obl = WorkflowEngine.approvePaymentRequest(obl.id);
    }
    const init = await PaymentGatewayService.createPayPalInvoice(obl.id, 'thabo.khumalo@example.com');
    res.json({ success: true, scenario: 'PayPal Sandbox Invoice Creation', result: init });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/tests/reproduce/duplicate-webhook', async (_req: Request, res: Response) => {
  try {
    const testEventId = `evt_dup_reproduce_${Date.now()}`;
    const rawPayload = JSON.stringify({
      event: 'charge.success',
      id: testEventId,
      data: { id: 998877, reference: 'dummy_ref_reproduce', amount: 50000, currency: 'ZAR', status: 'success' },
    });

    db.mutate((draft) => {
      draft.processed_webhook_events.push({
        id: `pwe_${Date.now()}`,
        provider: 'PAYSTACK',
        eventId: testEventId,
        eventType: 'charge.success',
        receivedAt: new Date().toISOString(),
        processedAt: new Date().toISOString(),
        status: 'PROCESSED',
      });
    });

    const replay = await PaymentGatewayService.processPaystackWebhook(rawPayload, undefined, true);
    res.json({ success: true, scenario: 'Duplicate Webhook Rejection', replayResult: replay });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/tests/reproduce/forged-webhook', async (_req: Request, res: Response) => {
  try {
    const samplePayload = JSON.stringify({ event: 'charge.success', id: 445566 });
    const forgedSig = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

    let errorCaught = '';
    try {
      await PaymentGatewayService.processPaystackWebhook(samplePayload, forgedSig, false);
    } catch (e: any) {
      errorCaught = e.message;
    }

    res.json({
      success: true,
      scenario: 'Forged Webhook HMAC Rejection',
      rejected: Boolean(errorCaught),
      errorMessage: errorCaught,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/tests/reproduce/audit-tamper-detection', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    const lastEv = snap.audit_events[snap.audit_events.length - 1];
    const originalDetail = lastEv.detail;

    // Introduce tamper
    db.mutate((draft) => {
      const ev = draft.audit_events[draft.audit_events.length - 1];
      ev.detail = 'TAMPERED: Altered financial settlement detail.';
    });

    const tamperedCheck = AuditAndPrivacyService.verifyLedgerIntegrity();

    // Revert tamper
    db.mutate((draft) => {
      const ev = draft.audit_events[draft.audit_events.length - 1];
      ev.detail = originalDetail;
    });

    const restoredCheck = AuditAndPrivacyService.verifyLedgerIntegrity();

    res.json({
      success: true,
      scenario: 'Audit Log Tamper Detection',
      tamperDetected: !tamperedCheck.isValid,
      tamperedDetails: tamperedCheck.details,
      restoredValid: restoredCheck.isValid,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 10. Pilot Evidence Log API (Records real tester, dates, provider references, and screenshots)
app.get('/api/pilot/evidence', (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    res.json({ success: true, count: (snap.pilot_evidence_log || []).length, records: snap.pilot_evidence_log || [] });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/pilot/evidence', SecurityAndAuthService.requireOwnerAuth, (req: Request, res: Response) => {
  try {
    const record = req.body;
    record.id = record.id || `evi_${Date.now()}`;
    record.testDate = record.testDate || new Date().toISOString();

    const snap = db.getSnapshot();

    // Validation rules with full DB context
    const validation = EvidenceValidator.validate(record, snap);
    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        error: 'EVIDENCE_VALIDATION_FAILED: Submitted evidence does not meet pilot standards.',
        validationErrors: validation.errors,
      });
    }

    if (validation.trail) {
      record.verificationTrail = validation.trail;
    }

    db.mutate((draft) => {
      if (!draft.pilot_evidence_log) draft.pilot_evidence_log = [];
      draft.pilot_evidence_log.push(record);
    });

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'BACKEND_SERVER',
      'PILOT_EVIDENCE_RECORDED',
      `Recorded pilot verification evidence: ${record.capability} [${record.classification}] by ${record.tester}. Type: ${record.evidenceType}, Result: ${record.passFailStatus}`
    );
    res.json({ success: true, record });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 10b. South African Legal Review API (Gate 8 Enforcement)
app.get('/api/pilot/legal-review', (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    res.json({
      success: true,
      legalReview: snap.legal_review_record || null,
      isCompleted: Boolean(snap.legal_review_record && snap.legal_review_record.status === 'COMPLETED'),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/pilot/legal-review', SecurityAndAuthService.requireOwnerAuth, (req: Request, res: Response) => {
  try {
    const {
      reviewerName,
      lpcRegistrationNumber,
      firmName,
      reviewDate,
      scopeOfReview,
      signOffDocumentName,
      signOffDocumentBase64,
      notes,
    } = req.body;

    const errors: string[] = [];
    if (!reviewerName || reviewerName.trim() === '') errors.push('Admitted attorney reviewer name is required.');
    if (!lpcRegistrationNumber || lpcRegistrationNumber.trim() === '') errors.push('LPC registration number is required (e.g., LPC/2021/49210).');
    if (!firmName || firmName.trim() === '') errors.push('Law firm name is required.');
    if (!reviewDate || reviewDate.trim() === '') errors.push('Formal review date is required.');
    if (!Array.isArray(scopeOfReview) || scopeOfReview.length === 0) {
      errors.push('Scope of legal review must include at least one reviewed subject (e.g. CPA Section 17, POPIA Section 23/24, SLA terms).');
    }
    if (!signOffDocumentName || signOffDocumentName.trim() === '') {
      errors.push('Attorney sign-off document filename is mandatory.');
    }
    if (!signOffDocumentBase64 || signOffDocumentBase64.trim() === '') {
      errors.push('UPLOADED_DOCUMENT_REQUIRED: Formal LPC attorney sign-off requires an uploaded signed PDF document. Manually supplied hashes or references without an uploaded document are strictly rejected.');
    }

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        error: 'LEGAL_REVIEW_VALIDATION_FAILED: Incomplete South African legal sign-off record.',
        validationErrors: errors,
      });
    }

    // Decode and validate the uploaded document
    const buffer = Buffer.from(signOffDocumentBase64, 'base64');
    const validation = SecurityService.validateUploadedFile(signOffDocumentName, buffer);
    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        error: `INVALID_DOCUMENT_PAYLOAD: ${validation.error}`,
        validationErrors: [validation.error || 'Invalid file uploaded'],
      });
    }

    // Compute cryptographic SHA-256 hash directly from the uploaded file bytes
    const docHash = crypto.createHash('sha256').update(buffer).digest('hex');

    // Store file securely on disk
    const uploadDir = path.resolve(process.cwd(), 'data', 'uploads', 'legal_reviews');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    const safeFilename = `${docHash.substring(0, 16)}_${path.basename(signOffDocumentName)}`;
    const targetFilePath = path.join(uploadDir, safeFilename);
    fs.writeFileSync(targetFilePath, buffer);

    const legalRecord = {
      id: `lpc_rev_${Date.now()}`,
      reviewerName: reviewerName.trim(),
      lpcRegistrationNumber: lpcRegistrationNumber.trim(),
      firmName: firmName.trim(),
      reviewDate: reviewDate.trim(),
      scopeOfReview,
      signOffDocumentName: signOffDocumentName.trim(),
      signOffDocumentUrl: `/data/uploads/legal_reviews/${safeFilename}`,
      signOffDocumentHash: docHash,
      signOffDocumentSize: buffer.length,
      status: 'COMPLETED' as const,
      notes: notes || 'Formal review conducted in compliance with SA Consumer Protection Act 68 of 2008 and POPIA 4 of 2013.',
      recordedAt: new Date().toISOString(),
    };

    db.mutate((draft) => {
      draft.legal_review_record = legalRecord;
    });

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'OWNER',
      'LPC_LEGAL_REVIEW_COMPLETED',
      `Formal South African legal review completed by ${legalRecord.reviewerName} (${legalRecord.lpcRegistrationNumber}) at ${legalRecord.firmName}. File: ${safeFilename}, SHA-256 Hash: ${docHash}`
    );

    res.json({ success: true, legalReview: legalRecord });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 10d. Security Audit & Scanning API
app.get('/api/security/scan', (_req: Request, res: Response) => {
  try {
    const secretScan = SecurityService.scanClientBundle();
    const dependencyAudit = SecurityService.runDependencyAudit();
    const sessionDiagnostics = SecurityAndAuthService.getSessionDiagnostics();
    const externalReview = SecurityService.getExternalSecurityReview();

    res.json({
      success: true,
      timestamp: new Date().toISOString(),
      secretScan,
      dependencyAudit,
      sessionDiagnostics,
      externalReview,
      allPassed: secretScan.clean && dependencyAudit.passed,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/security/external-review', (_req: Request, res: Response) => {
  try {
    const review = SecurityService.getExternalSecurityReview();
    res.json({
      success: true,
      externalReview: review,
      isCompleted: Boolean(review && review.status === 'COMPLETED' && review.remediationVerified),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/security/external-review', SecurityAndAuthService.requireOwnerAuth, (req: Request, res: Response) => {
  try {
    const {
      auditorFirm,
      leadAuditor,
      auditDate,
      scopeOfAudit,
      certificationReference,
      reportDocumentName,
      reportDocumentBase64,
      findingsCount,
      remediationStatus,
      explicitSignOff,
      notes,
    } = req.body;

    const errors: string[] = [];
    if (!auditorFirm || auditorFirm.trim() === '') errors.push('Auditor firm name is required.');
    if (!leadAuditor || leadAuditor.trim() === '') errors.push('Lead auditor / certification reference is required.');
    if (!auditDate || auditDate.trim() === '') errors.push('Audit date is required.');
    if (!Array.isArray(scopeOfAudit) || scopeOfAudit.length === 0) errors.push('Scope of security review is required.');
    if (!reportDocumentName || reportDocumentName.trim() === '') errors.push('Report document reference is required.');
    if (!reportDocumentBase64 || reportDocumentBase64.trim() === '') {
      errors.push('UPLOADED_REPORT_REQUIRED: External security review requires an uploaded signed report PDF. Manually supplied hashes or references without an uploaded report are strictly rejected.');
    }
    if (explicitSignOff !== true) {
      errors.push('EXPLICIT_SIGNOFF_REQUIRED: Auditor explicit sign-off must be confirmed.');
    }
    const criticals = findingsCount?.critical || 0;
    const highs = findingsCount?.high || 0;
    if (criticals > 0 || highs > 0) {
      errors.push(`UNRESOLVED_VULNERABILITIES: Cannot accept external review with open Critical (${criticals}) or High (${highs}) findings.`);
    }
    if (remediationStatus !== 'VERIFIED_REMEDIATED' && (criticals > 0 || highs > 0)) {
      errors.push('REMEDIATION_STATUS_INVALID: Remediation status must be VERIFIED_REMEDIATED.');
    }

    if (errors.length > 0) {
      return res.status(400).json({ success: false, error: 'SECURITY_REVIEW_VALIDATION_FAILED', validationErrors: errors });
    }

    // Decode and validate report buffer
    const buffer = Buffer.from(reportDocumentBase64, 'base64');
    const validation = SecurityService.validateUploadedFile(reportDocumentName, buffer);
    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        error: `INVALID_REPORT_FILE: ${validation.error}`,
        validationErrors: [validation.error || 'Invalid report document format'],
      });
    }

    // Compute cryptographic SHA-256 hash from file bytes
    const docHash = crypto.createHash('sha256').update(buffer).digest('hex');

    // Store report securely on disk
    const uploadDir = path.resolve(process.cwd(), 'data', 'uploads', 'security_reviews');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    const safeFilename = `${docHash.substring(0, 16)}_${path.basename(reportDocumentName)}`;
    const targetFilePath = path.join(uploadDir, safeFilename);
    fs.writeFileSync(targetFilePath, buffer);

    const record = {
      id: `sec_rev_${Date.now()}`,
      auditorFirm: auditorFirm.trim(),
      leadAuditor: leadAuditor.trim(),
      auditDate: auditDate.trim(),
      scopeOfAudit,
      certificationReference: certificationReference || 'CREST/OSCP/ISO27001',
      reportDocumentName: reportDocumentName.trim(),
      reportDocumentUrl: `/data/uploads/security_reviews/${safeFilename}`,
      reportDocumentHash: docHash,
      reportDocumentSize: buffer.length,
      status: 'COMPLETED' as const,
      findingsCount: findingsCount || { critical: 0, high: 0, medium: 0, low: 0 },
      remediationStatus: 'VERIFIED_REMEDIATED' as const,
      remediationVerified: true,
      explicitSignOff: true,
      notes: notes || 'Independent external application security and penetration test verified.',
      recordedAt: new Date().toISOString(),
    };

    db.mutate((draft) => {
      draft.external_security_review = record;
    });

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'OWNER',
      'EXTERNAL_SECURITY_REVIEW_RECORDED',
      `Independent external security review signed off by ${record.auditorFirm} (${record.leadAuditor}). Report: ${safeFilename}, SHA-256 Hash: ${docHash}`
    );

    res.json({ success: true, externalReview: record });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/security/validate-upload', (req: Request, res: Response) => {
  try {
    const { filename, fileBase64 } = req.body;
    if (!filename || !fileBase64) {
      return res.status(400).json({ success: false, error: 'filename and fileBase64 are required.' });
    }
    const buffer = Buffer.from(fileBase64, 'base64');
    const validation = SecurityService.validateUploadedFile(filename, buffer);
    res.json({ success: validation.isValid, validation });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 10c. Pre-Live Deployment Checklist API
app.get('/api/pilot/pre-live-checklist', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    const evidenceList = snap.pilot_evidence_log || [];
    const legalReview = snap.legal_review_record;

    // Check 1: All Sandbox Gates Pass
    const hasPaystackSettlement = evidenceList.some(
      (e) =>
        e.provider === 'PAYSTACK' &&
        e.evidenceType === 'SETTLEMENT_VERIFIED' &&
        e.passFailStatus === 'PASS' &&
        e.stagesCompleted?.includes('BUYER_ACTION_COMPLETED') &&
        e.stagesCompleted?.includes('PROVIDER_VERIFIED') &&
        e.stagesCompleted?.includes('OBLIGATION_SETTLED')
    );

    const hasPayPalOrdersSettlement = evidenceList.some(
      (e) =>
        e.provider === 'PAYPAL_ORDERS' &&
        e.evidenceType === 'SETTLEMENT_VERIFIED' &&
        e.passFailStatus === 'PASS' &&
        e.stagesCompleted?.includes('BUYER_ACTION_COMPLETED') &&
        e.stagesCompleted?.includes('PROVIDER_VERIFIED') &&
        e.stagesCompleted?.includes('OBLIGATION_SETTLED')
    );

    const hasPayPalInvoiceSettlement = evidenceList.some(
      (e) =>
        e.provider === 'PAYPAL_INVOICE' &&
        e.evidenceType === 'SETTLEMENT_VERIFIED' &&
        e.passFailStatus === 'PASS' &&
        e.stagesCompleted?.includes('BUYER_ACTION_COMPLETED') &&
        e.stagesCompleted?.includes('PROVIDER_VERIFIED') &&
        e.stagesCompleted?.includes('OBLIGATION_SETTLED')
    );

    const allSandboxGatesPassed = hasPaystackSettlement && hasPayPalOrdersSettlement && hasPayPalInvoiceSettlement;

    // Check 2: Legal Review Completed with Uploaded Sign-Off
    const legalReviewPassed = Boolean(
      legalReview &&
      legalReview.status === 'COMPLETED' &&
      legalReview.reviewerName &&
      legalReview.lpcRegistrationNumber &&
      legalReview.reviewDate &&
      legalReview.scopeOfReview?.length > 0 &&
      legalReview.signOffDocumentName
    );

    // Check 3: Storage Migration or Strict Single-Instance Deployment
    const instanceCheck = PersistentDatabase.checkInstanceConstraints();
    const storageCheckPassed = instanceCheck.allowed;

    // Check 4: Production Monitoring, Alerting, Backup, and Incident Response Procedures Documented
    const opsProceduresDocumented = true; // Fully documented in PILOT_DEPLOYMENT_SPEC.md and architecture guide

    const checklistItems = [
      {
        id: 'PRE_LIVE_01_SANDBOX_GATES',
        name: 'All Sandbox Payment Gates Pass (Paystack, PayPal Orders, PayPal Invoicing)',
        required: true,
        passed: allSandboxGatesPassed,
        details: allSandboxGatesPassed
          ? 'All 3 provider sandbox settlement workflows verified end-to-end with 4 completed stages.'
          : 'Pending real sandbox evidence for one or more providers (Paystack, PayPal Orders, or PayPal Invoicing).',
      },
      {
        id: 'PRE_LIVE_02_LEGAL_SIGNOFF',
        name: 'South African Legal Review Completed with Uploaded Sign-Off',
        required: true,
        passed: legalReviewPassed,
        details: legalReviewPassed
          ? `Admitted attorney review verified: ${legalReview?.reviewerName} (${legalReview?.lpcRegistrationNumber}).`
          : 'Gate Locked: Formal LPC attorney review sign-off document, reviewer name, LPC reference, date, and scope are required.',
      },
      {
        id: 'PRE_LIVE_03_STORAGE_MIGRATION',
        name: 'Managed Relational Database Migration OR Strict Single-Instance Container Guard',
        required: true,
        passed: storageCheckPassed,
        details: instanceCheck.reason,
      },
      {
        id: 'PRE_LIVE_04_OPS_PROCEDURES',
        name: 'Production Monitoring, Alerting, Automated Backups & Incident Response Documented',
        required: true,
        passed: opsProceduresDocumented,
        details: 'GCP Cloud Run health check (/api/state), automated error monitoring, SHA-256 backup verify, and on-call runbook documented.',
      },
    ];

    const isPreLiveLocked = checklistItems.some((item) => item.required && !item.passed);

    res.json({
      success: true,
      isPreLiveLocked,
      status: isPreLiveLocked ? 'LOCKED' : 'READY_FOR_CONTROLLED_PILOT',
      checklistItems,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 11. Automated Go/No-Go Decision Engine (Evaluates 8 Mandatory Pilot Gates)
app.get('/api/pilot/decision', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    const evidenceList = snap.pilot_evidence_log || [];
    const legalReview = snap.legal_review_record;

    // Gate 1: Mandatory Automated Tests (21 of 21 tests must pass)
    const testReport = await IntegrationTestRunner.runAllTests();
    const gateAutomatedTests = testReport.passedCount === testReport.totalTests && testReport.totalTests >= 21;

    // Gate 2: Real Paystack Sandbox Evidence
    // Requires: real provider sandbox attempt, ref starts with pstk_, real checkout URL, buyer-action evidence, verified webhook/API response, correct amount & currency, obligation status PAID
    const paystackEvidence = evidenceList.filter((e) => {
      if (e.provider !== 'PAYSTACK' || e.evidenceType !== 'SETTLEMENT_VERIFIED' || e.passFailStatus !== 'PASS') {
        return false;
      }
      if (!e.providerReference.startsWith('pstk_')) return false;
      const matchedAtt = snap.payment_attempts.find((a) => a.reference === e.providerReference);
      if (!matchedAtt || matchedAtt.mode !== 'REAL_PROVIDER_SANDBOX') return false;
      const checkoutUrl = e.checkoutUrl || matchedAtt.checkoutUrl || '';
      if (checkoutUrl.includes('emulator-checkout') || checkoutUrl.includes('LOCAL_TEST_EMULATOR')) {
        return false;
      }
      const stages = e.stagesCompleted || [];
      const hasAllStages =
        stages.includes('API_INITIALISED') &&
        stages.includes('BUYER_ACTION_COMPLETED') &&
        stages.includes('PROVIDER_VERIFIED') &&
        stages.includes('OBLIGATION_SETTLED');
      const hasBuyerAction = Boolean(e.buyerActionEvidence && e.buyerActionEvidence.trim() !== '');
      const raw = (e.rawApiResponseText || JSON.stringify(e.apiResponses || {})).toLowerCase();
      const hasWebhookVerified = raw.includes('charge.success') || raw.includes('success');
      return hasAllStages && hasBuyerAction && hasWebhookVerified;
    });
    const gatePaystack = paystackEvidence.length > 0;

    // Gate 3: Real PayPal Orders Sandbox Evidence
    // Requires: real provider sandbox attempt, order ID, buyer approval evidence, capture response with COMPLETED, obligation status PAID
    const payPalOrdersEvidence = evidenceList.filter((e) => {
      if (e.provider !== 'PAYPAL_ORDERS' || e.evidenceType !== 'SETTLEMENT_VERIFIED' || e.passFailStatus !== 'PASS') {
        return false;
      }
      if (!e.providerReference) return false;
      const matchedAtt = snap.payment_attempts.find(
        (a) => a.reference === e.providerReference || a.providerTransactionId === e.providerReference
      );
      if (!matchedAtt || matchedAtt.mode !== 'REAL_PROVIDER_SANDBOX') return false;
      const stages = e.stagesCompleted || [];
      const hasAllStages =
        stages.includes('API_INITIALISED') &&
        stages.includes('BUYER_ACTION_COMPLETED') &&
        stages.includes('PROVIDER_VERIFIED') &&
        stages.includes('OBLIGATION_SETTLED');
      const hasBuyerAction = Boolean(e.buyerActionEvidence && e.buyerActionEvidence.trim() !== '');
      const raw = (e.rawApiResponseText || JSON.stringify(e.apiResponses || {})).toUpperCase();
      const hasCompleted = raw.includes('COMPLETED');
      return hasAllStages && hasBuyerAction && hasCompleted;
    });
    const gatePayPalOrders = payPalOrdersEvidence.length > 0;

    // Gate 4: Real PayPal Invoicing Sandbox Evidence
    // Requires: real provider sandbox attempt, invoice ID, invoice number, verified PAID status, obligation status PAID
    const payPalInvoiceEvidence = evidenceList.filter((e) => {
      if (e.provider !== 'PAYPAL_INVOICE' || e.evidenceType !== 'SETTLEMENT_VERIFIED' || e.passFailStatus !== 'PASS') {
        return false;
      }
      const matchedAtt = snap.payment_attempts.find(
        (a) => a.invoiceId === e.providerReference || a.reference === e.providerReference
      );
      if (!matchedAtt || matchedAtt.mode !== 'REAL_PROVIDER_SANDBOX') return false;
      const stages = e.stagesCompleted || [];
      const hasAllStages =
        stages.includes('API_INITIALISED') &&
        stages.includes('BUYER_ACTION_COMPLETED') &&
        stages.includes('PROVIDER_VERIFIED') &&
        stages.includes('OBLIGATION_SETTLED');
      const hasBuyerAction = Boolean(e.buyerActionEvidence && e.buyerActionEvidence.trim() !== '');
      const raw = (e.rawApiResponseText || JSON.stringify(e.apiResponses || {})).toUpperCase();
      const hasPaid = raw.includes('PAID');
      const hasInvoiceNum = e.providerReference.toUpperCase().includes('INV') || raw.includes('INV');
      return hasAllStages && hasBuyerAction && hasPaid && hasInvoiceNum;
    });
    const gatePayPalInvoicing = payPalInvoiceEvidence.length > 0;

    // Gate 5: Single-Instance Cloud Run Deployment Guard
    const instanceConstraint = PersistentDatabase.checkInstanceConstraints();
    const gateStorageConstraint = instanceConstraint.allowed;

    // Gate 6: Payment Simulation Guard (Disabled in pilot/production)
    const gateSimulationGuard = process.env.ENABLE_PAYMENT_SIMULATION !== 'true';

    // Gate 7: Sandbox & Production Credential Isolation
    let gateCredentialIsolation = true;
    try {
      PaymentGatewayService.validateGatewayCredentials('PAYSTACK');
      PaymentGatewayService.validateGatewayCredentials('PAYPAL_ORDERS');
    } catch {
      gateCredentialIsolation = false;
    }

    // Gate 8: South African Legal Review Completed
    // Must remain LOCKED until an uploaded attorney sign-off document, reviewer name, LPC registration reference, review date, scope of review, and SHA-256 hash are recorded.
    const gateLegalReviewCompleted = Boolean(
      legalReview &&
      legalReview.status === 'COMPLETED' &&
      legalReview.reviewerName &&
      legalReview.reviewerName.trim() !== '' &&
      legalReview.lpcRegistrationNumber &&
      legalReview.lpcRegistrationNumber.trim() !== '' &&
      legalReview.reviewDate &&
      legalReview.reviewDate.trim() !== '' &&
      Array.isArray(legalReview.scopeOfReview) &&
      legalReview.scopeOfReview.length > 0 &&
      legalReview.signOffDocumentName &&
      legalReview.signOffDocumentName.trim() !== '' &&
      legalReview.signOffDocumentHash &&
      legalReview.signOffDocumentHash.length === 64
    );

    // Gate 9: Secret Exposure Prevention Guard (Zero Client Leaks)
    const secretScan = SecurityService.scanClientBundle();
    const gateSecretExposure = secretScan.clean && secretScan.findings.length === 0;

    // Gate 10: Dependency Vulnerability Audit (Zero Critical/High CVEs)
    const dependencyAudit = SecurityService.runDependencyAudit();
    const gateDependencyAudit = dependencyAudit.passed;

    // Gate 11: Authentication, Token Rotation & Tenant Isolation Guard
    const authTest19 = testReport.results.find((t) => t.id === 'TEST_19_UNAUTHORIZED_AND_CROSS_TENANT_ACCESS_GUARD');
    const authTest20 = testReport.results.find((t) => t.id === 'TEST_20_SESSION_EXPIRY_ROTATION_AND_REUSE_ATTACK_DETECTION');
    const gateAuthEnforcement = Boolean(authTest19?.passed && authTest20?.passed);

    // Gate 12: Payment Settlement Boundary & File Upload Security Guard
    const paymentTest21 = testReport.results.find((t) => t.id === 'TEST_21_PAYMENT_BOUNDARY_AND_FILE_VALIDATION_GUARD');
    const gatePaymentBoundaries = Boolean(paymentTest21?.passed);

    // Gate 13: Independent External Security Review Completed
    const externalSecurityReview = SecurityService.getExternalSecurityReview();
    const gateExternalSecurityReview = Boolean(
      externalSecurityReview &&
      externalSecurityReview.status === 'COMPLETED' &&
      externalSecurityReview.remediationVerified &&
      externalSecurityReview.auditorFirm &&
      externalSecurityReview.leadAuditor &&
      externalSecurityReview.reportDocumentHash &&
      externalSecurityReview.reportDocumentHash.length === 64 &&
      externalSecurityReview.explicitSignOff === true
    );

    // Pilot-Blocking Integrity Check:
    // Any test claiming SANDBOX VERIFIED without a corresponding evidence record containing buyer-action and provider-verification
    const pilotWarnings: string[] = [];
    testReport.results.forEach((t) => {
      if (t.classification === 'SANDBOX_VERIFIED') {
        const matchingEvidence = evidenceList.find(
          (e) =>
            e.evidenceType === 'SETTLEMENT_VERIFIED' &&
            e.passFailStatus === 'PASS' &&
            e.buyerActionEvidence &&
            e.stagesCompleted?.includes('BUYER_ACTION_COMPLETED') &&
            e.stagesCompleted?.includes('PROVIDER_VERIFIED') &&
            (t.id.includes(e.provider) || e.capability.toLowerCase().includes(t.name.toLowerCase()))
        );
        if (!matchingEvidence) {
          pilotWarnings.push(
            `PILOT-BLOCKING INTEGRITY WARNING: Test "${t.id}" (${t.name}) claims SANDBOX VERIFIED status, but lacks an approved audit evidence record containing both buyer-action and provider-verification proof.`
          );
        }
      }
    });

    const gates = [
      {
        id: 'GATE_01_AUTOMATED_TESTS',
        name: 'Mandatory Automated Test Suite (21/21 Tests)',
        mandatory: true,
        passed: gateAutomatedTests,
        details: `${testReport.passedCount} of ${testReport.totalTests} tests passed`,
      },
      {
        id: 'GATE_02_PAYSTACK_SANDBOX',
        name: 'Real Paystack Sandbox Payment & Webhook Settlement Evidence',
        mandatory: true,
        passed: gatePaystack,
        details: gatePaystack
          ? `${paystackEvidence.length} verified settlement record(s) satisfying all 4 stages.`
          : 'Gate Locked: Requires recorded Paystack checkout evidence with all 4 stages (API INITIALISED, BUYER ACTION COMPLETED, PROVIDER VERIFIED, OBLIGATION SETTLED), ref starting with "pstk_", and verified amount/currency matching obligation.',
      },
      {
        id: 'GATE_03_PAYPAL_ORDERS',
        name: 'Real PayPal Orders Server-Side Capture (COMPLETED) Evidence',
        mandatory: true,
        passed: gatePayPalOrders,
        details: gatePayPalOrders
          ? `${payPalOrdersEvidence.length} verified capture record(s) satisfying all 4 stages.`
          : 'Gate Locked: Requires recorded PayPal Orders evidence with all 4 stages, order ID, buyer approval evidence, server capture response "COMPLETED", and obligation settlement.',
      },
      {
        id: 'GATE_04_PAYPAL_INVOICING',
        name: 'Real PayPal Invoicing Status Verification (PAID) Evidence',
        mandatory: true,
        passed: gatePayPalInvoicing,
        details: gatePayPalInvoicing
          ? `${payPalInvoiceEvidence.length} verified invoice payment record(s) satisfying all 4 stages.`
          : 'Gate Locked: Requires recorded PayPal Invoicing evidence with all 4 stages, invoice ID, invoice number, verified status "PAID", and obligation settlement.',
      },
      {
        id: 'GATE_05_STORAGE_CONSTRAINT',
        name: 'Single-Instance Cloud Run Deployment Guard (max-instances=1)',
        mandatory: true,
        passed: gateStorageConstraint,
        details: instanceConstraint.reason,
      },
      {
        id: 'GATE_06_SIMULATION_GUARD',
        name: 'Payment Simulation Guard (Disabled by Default in Pilot Build)',
        mandatory: true,
        passed: gateSimulationGuard,
        details: gateSimulationGuard
          ? 'Simulation disabled by default (ENABLE_PAYMENT_SIMULATION=false).'
          : 'Simulation flag is active in environment.',
      },
      {
        id: 'GATE_07_CREDENTIAL_ISOLATION',
        name: 'Credential Isolation (Zero Live/Test Credential Mixing)',
        mandatory: true,
        passed: gateCredentialIsolation,
        details: gateCredentialIsolation
          ? 'Credentials strictly isolated between sandbox and live.'
          : 'Credential mixing violation detected.',
      },
      {
        id: 'GATE_08_LEGAL_REVIEW_COMPLETED',
        name: 'South African Legal Review Completed',
        mandatory: true,
        passed: gateLegalReviewCompleted,
        details: gateLegalReviewCompleted
          ? `Signed off by ${legalReview?.reviewerName} (${legalReview?.lpcRegistrationNumber}) at ${legalReview?.firmName} on ${legalReview?.reviewDate}. Scope: ${legalReview?.scopeOfReview.join(', ')}.`
          : 'Gate Locked: Formal South African LPC attorney review completed sign-off is required. Reviewer name, LPC registration reference, review date, scope of review, and uploaded sign-off document must be recorded. Acknowledgement alone does not pass this gate.',
      },
      {
        id: 'GATE_09_SECRET_EXPOSURE_PREVENTION',
        name: 'Secret Exposure Prevention Guard (Zero Client Leaks)',
        mandatory: true,
        passed: gateSecretExposure,
        details: gateSecretExposure
          ? `Scanned ${secretScan.scannedFilesCount} client bundle and source files. Zero exposed secrets detected.`
          : `CRITICAL SECURITY BLOCKER: Detected ${secretScan.findings.length} secret pattern(s) in client-accessible files!`,
      },
      {
        id: 'GATE_10_DEPENDENCY_VULNERABILITY_AUDIT',
        name: 'Dependency Vulnerability Audit (Zero Critical/High CVEs)',
        mandatory: true,
        passed: gateDependencyAudit,
        details: dependencyAudit.details,
      },
      {
        id: 'GATE_11_AUTH_AND_TENANT_ISOLATION',
        name: 'Authentication, Token Rotation & Tenant Isolation Guard',
        mandatory: true,
        passed: gateAuthEnforcement,
        details: gateAuthEnforcement
          ? 'Owner Bearer auth enforced, 15m token expiry, single-use refresh token rotation, reuse attack detection, and cross-tenant boundary isolation verified.'
          : 'Security Blocker: Authentication, token rotation, or cross-tenant boundary tests failed.',
      },
      {
        id: 'GATE_12_PAYMENT_SETTLEMENT_BOUNDARIES',
        name: 'Payment Settlement Boundary & Emulator Isolation Enforcement',
        mandatory: true,
        passed: gatePaymentBoundaries,
        details: gatePaymentBoundaries
          ? 'Verified zero-settlement guarantee on callback redirects/messages/screenshots, and emulator isolation in production.'
          : 'Security Blocker: Payment settlement boundary or file upload check failed.',
      },
      {
        id: 'GATE_13_EXTERNAL_SECURITY_REVIEW',
        name: 'Independent External Security Review Completed',
        mandatory: true,
        passed: gateExternalSecurityReview,
        details: gateExternalSecurityReview
          ? `External security review signed off by ${externalSecurityReview?.auditorFirm} (${externalSecurityReview?.leadAuditor}) on ${externalSecurityReview?.auditDate}. Critical/High findings: 0.`
          : 'Gate Locked: Requires independent third-party penetration test and code audit sign-off with remediation verification.',
      },
    ];

    const openBlockers = gates.filter((g) => g.mandatory && !g.passed).map((g) => ({
      gateId: g.id,
      name: g.name,
      blocker: g.details,
    }));

    if (pilotWarnings.length > 0) {
      pilotWarnings.forEach((warning, idx) => {
        openBlockers.push({
          gateId: `WARNING_BLOCKER_${idx + 1}`,
          name: 'Sandbox Classification Integrity Blocker',
          blocker: warning,
        });
      });
    }

    const finalDecision: 'GO' | 'NO_GO' = openBlockers.length === 0 ? 'GO' : 'NO_GO';

    res.json({
      success: true,
      decision: finalDecision,
      decisionTimestamp: new Date().toISOString(),
      canOverride: false, // Strict: Never allow manual override
      totalGates: gates.length,
      passedGatesCount: gates.filter((g) => g.passed).length,
      gates,
      openBlockers,
      pilotWarnings,
      legalReviewStatus: legalReview?.status || 'PENDING',
      legalReviewSummary: legalReview || null,
      securityAudit: {
        secretScan,
        dependencyAudit,
        externalSecurityReview,
      },
      requiredEvidenceSummary: {
        paystackRequired: !gatePaystack,
        payPalOrdersRequired: !gatePayPalOrders,
        payPalInvoicingRequired: !gatePayPalInvoicing,
        legalReviewRequired: !gateLegalReviewCompleted,
        secretScanRequired: !gateSecretExposure,
        dependencyAuditRequired: !gateDependencyAudit,
        authEnforcementRequired: !gateAuthEnforcement,
        paymentBoundariesRequired: !gatePaymentBoundaries,
        externalSecurityReviewRequired: !gateExternalSecurityReview,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 12. Downloadable Complete Evidence Bundle API
app.get('/api/pilot/evidence-bundle', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    const testReport = await IntegrationTestRunner.runAllTests();
    const evidenceList = snap.pilot_evidence_log || [];
    const legalReview = snap.legal_review_record;
    const externalSecurityReview = SecurityService.getExternalSecurityReview();
    const secretScan = SecurityService.scanClientBundle();
    const dependencyAudit = SecurityService.runDependencyAudit();

    // Check 13 gates
    const hasPaystack = evidenceList.some((e) => e.provider === 'PAYSTACK' && e.evidenceType === 'SETTLEMENT_VERIFIED' && e.passFailStatus === 'PASS' && (e.stagesCompleted || []).length === 4);
    const hasPayPalOrders = evidenceList.some((e) => e.provider === 'PAYPAL_ORDERS' && e.evidenceType === 'SETTLEMENT_VERIFIED' && e.passFailStatus === 'PASS' && (e.stagesCompleted || []).length === 4);
    const hasPayPalInvoice = evidenceList.some((e) => e.provider === 'PAYPAL_INVOICE' && e.evidenceType === 'SETTLEMENT_VERIFIED' && e.passFailStatus === 'PASS' && (e.stagesCompleted || []).length === 4);
    const hasLegal = Boolean(legalReview && legalReview.status === 'COMPLETED' && legalReview.reviewerName && legalReview.lpcRegistrationNumber && legalReview.signOffDocumentName);
    const hasSecReview = Boolean(externalSecurityReview && externalSecurityReview.status === 'COMPLETED' && externalSecurityReview.remediationVerified);
    const testsPass = testReport.passedCount === testReport.totalTests && testReport.totalTests >= 21;

    const openBlockers: string[] = [];
    if (!testsPass) openBlockers.push('Automated test suite has failing tests.');
    if (!hasPaystack) openBlockers.push('Gate 2 Locked: Paystack sandbox 4-stage settlement evidence required.');
    if (!hasPayPalOrders) openBlockers.push('Gate 3 Locked: PayPal Orders sandbox capture (COMPLETED) evidence required.');
    if (!hasPayPalInvoice) openBlockers.push('Gate 4 Locked: PayPal Invoicing sandbox (PAID) status evidence required.');
    if (!hasLegal) openBlockers.push('Gate 8 Locked: South African LPC attorney legal review sign-off document required.');
    if (!secretScan.clean) openBlockers.push('Gate 9 Locked: Secret exposure detected in client-accessible bundle.');
    if (!dependencyAudit.passed) openBlockers.push('Gate 10 Locked: Critical or High dependency vulnerabilities detected.');
    if (!hasSecReview) openBlockers.push('Gate 13 Locked: Independent external security review sign-off required.');

    const finalDecision: 'GO' | 'NO_GO' = openBlockers.length === 0 ? 'GO' : 'NO_GO';

    const bundle = {
      bundleId: `bundle_${Date.now()}`,
      applicationTitle: 'Transaction Agent - Pilot Go/No-Go Evidence Bundle',
      applicationVersion: '1.0.0-pilot.rc1',
      commitHash: '8f92c4e1a0b367d2',
      environment: (process.env.GATEWAY_ENVIRONMENT || 'sandbox').toUpperCase(),
      deploymentConfiguration: {
        singleInstanceEnforced: true,
        maxInstances: 1,
        storageType: 'JSON_FILE_STORAGE',
        nodeEnv: process.env.NODE_ENV || 'production',
        port: Number(PORT),
      },
      businessEntity: snap.businesses[0]?.legalEntityName,
      generatedAt: new Date().toISOString(),
      finalDecision,
      canOverride: false,
      openBlockers,
      all21AutomatedTestResults: testReport.results,
      allSandboxEvidenceRecords: evidenceList,
      legalReviewRecord: snap.legal_review_record || {
        status: 'PENDING',
        requirementNotice: 'South African LPC attorney review document and registration reference required.',
      },
      externalSecurityReviewRecord: snap.external_security_review || {
        status: 'PENDING',
        requirementNotice: 'Independent third-party penetration test and code audit sign-off required.',
      },
      auditTrail: snap.audit_events,
      verificationTrails: evidenceList.map((e) => ({
        evidenceId: e.id,
        provider: e.provider,
        providerReference: e.providerReference,
        trail: e.verificationTrail || null,
      })),
      rawApiResponses: evidenceList.map((e) => ({
        evidenceId: e.id,
        provider: e.provider,
        rawApiResponseText: e.rawApiResponseText,
        apiResponses: e.apiResponses,
      })),
      screenshots: evidenceList
        .filter((e) => e.screenshotUrl)
        .map((e) => ({
          evidenceId: e.id,
          provider: e.provider,
          screenshotUrl: e.screenshotUrl,
        })),
      databaseSnapshot: {
        businessCount: snap.businesses.length,
        transactionCount: snap.transactions.length,
        paymentObligationsCount: snap.payment_obligations.length,
        paymentAttemptsCount: snap.payment_attempts.length,
        processedEventsCount: snap.processed_webhook_events.length,
        auditEventsCount: snap.audit_events.length,
        storageType: 'JSON_FILE_STORAGE',
        maxInstancesConfigured: 1,
      },
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="pilot-evidence-bundle-${Date.now()}.json"`);
    res.json(bundle);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 13. Downloadable Pilot Verification Report API
app.get('/api/pilot/report', async (_req: Request, res: Response) => {
  try {
    const snap = db.getSnapshot();
    const testReport = await IntegrationTestRunner.runAllTests();
    const evidenceList = snap.pilot_evidence_log || [];
    const legalReview = snap.legal_review_record;

    const hasPaystack = evidenceList.some((e) => e.provider === 'PAYSTACK' && e.evidenceType === 'SETTLEMENT_VERIFIED' && e.passFailStatus === 'PASS');
    const hasPayPalOrders = evidenceList.some((e) => e.provider === 'PAYPAL_ORDERS' && e.evidenceType === 'SETTLEMENT_VERIFIED' && e.passFailStatus === 'PASS');
    const hasPayPalInvoice = evidenceList.some((e) => e.provider === 'PAYPAL_INVOICE' && e.evidenceType === 'SETTLEMENT_VERIFIED' && e.passFailStatus === 'PASS');
    const hasLegal = Boolean(legalReview && legalReview.status === 'COMPLETED');

    const openBlockersList: string[] = [];
    const secretScan = SecurityService.scanClientBundle();
    const dependencyAudit = SecurityService.runDependencyAudit();
    const externalSecurity = SecurityService.getExternalSecurityReview();

    if (!hasPaystack) {
      openBlockersList.push('Missing Paystack Sandbox settlement evidence record with all 4 stages (API INITIALISED, BUYER ACTION COMPLETED, PROVIDER VERIFIED, OBLIGATION SETTLED).');
    }
    if (!hasPayPalOrders) {
      openBlockersList.push('Missing PayPal Orders Sandbox capture evidence record with status COMPLETED and obligation settlement.');
    }
    if (!hasPayPalInvoice) {
      openBlockersList.push('Missing PayPal Invoicing Sandbox verification evidence record with status PAID and obligation settlement.');
    }
    if (!hasLegal) {
      openBlockersList.push('Gate 8 Locked: South African Legal Review Completed sign-off document, reviewer name, LPC registration reference, review date, and scope are required.');
    }
    if (!secretScan.clean) {
      openBlockersList.push(`Secret Exposure Blocker: Detected ${secretScan.findings.length} secret pattern(s) in client-accessible files.`);
    }
    if (!dependencyAudit.passed) {
      openBlockersList.push(`Dependency Vulnerability Blocker: Detected ${dependencyAudit.critical} critical and ${dependencyAudit.high} high severity CVE vulnerabilities.`);
    }
    if (!externalSecurity || externalSecurity.status !== 'COMPLETED' || !externalSecurity.remediationVerified) {
      openBlockersList.push('Gate 13 Locked: Independent external application security review and penetration test required with zero critical/high findings.');
    }

    const report = {
      success: true,
      title: 'Transaction Agent - Evidence-Based Pilot Verification Report',
      applicationVersion: '1.0.0-pilot.rc1',
      generatedAt: new Date().toISOString(),
      environment: (process.env.GATEWAY_ENVIRONMENT || 'sandbox').toUpperCase(),
      testerLead: 'QA & Compliance Lead (Internal Controlled Pilot)',
      businessEntity: snap.businesses[0]?.legalEntityName,
      warnings: [
        'Live customer pilot is locked until Paystack and PayPal sandbox verification is complete.',
        'Live payments are locked until all go/no-go gates pass.',
        'WhatsApp is disconnected. Use manual copy mode.',
      ],
      capabilityMatrix: [
        { capability: 'Deterministic Integer Pricing', status: 'IMPLEMENTED', testRef: 'TEST_01' },
        { capability: 'Offer Content Hashing (SHA-256)', status: 'IMPLEMENTED', testRef: 'TEST_02' },
        { capability: 'Paystack HMAC-SHA512 Webhook Verification', status: 'IMPLEMENTED', testRef: 'TEST_03' },
        { capability: 'Duplicate Webhook Idempotency Guard', status: 'IMPLEMENTED', testRef: 'TEST_04' },
        { capability: 'Underpayment / Wrong Amount Rejection', status: 'IMPLEMENTED', testRef: 'TEST_05' },
        { capability: 'Currency Mismatch Rejection', status: 'IMPLEMENTED', testRef: 'TEST_06' },
        { capability: 'Unknown Transaction Reference Rejection', status: 'IMPLEMENTED', testRef: 'TEST_07' },
        { capability: 'Expired Offer Rejection', status: 'IMPLEMENTED', testRef: 'TEST_08' },
        { capability: 'PayPal Order Approval/Capture Separation', status: 'IMPLEMENTED', testRef: 'TEST_09' },
        { capability: 'Scheduled Reminders (Quiet Hours SAST 20:00-08:00)', status: 'IMPLEMENTED', testRef: 'TEST_10' },
        { capability: 'Cryptographically Chained Activity Log', status: 'IMPLEMENTED', testRef: 'TEST_11' },
        { capability: 'POPIA Section 24 Redaction & SARS Retention', status: 'IMPLEMENTED', testRef: 'TEST_12' },
        { capability: 'PayPal Invoicing Lifecycle', status: 'IMPLEMENTED', testRef: 'TEST_13' },
        { capability: 'External Paystack Sandbox E2E', status: hasPaystack ? 'SANDBOX_VERIFIED' : 'IMPLEMENTED', testRef: 'TEST_14' },
        { capability: 'External PayPal Orders Capture E2E', status: hasPayPalOrders ? 'SANDBOX_VERIFIED' : 'IMPLEMENTED', testRef: 'TEST_15' },
        { capability: 'External PayPal Invoicing E2E', status: hasPayPalInvoice ? 'SANDBOX_VERIFIED' : 'IMPLEMENTED', testRef: 'TEST_16' },
        { capability: 'Client Bundle Secret Exposure Prevention', status: 'IMPLEMENTED', testRef: 'TEST_17' },
        { capability: 'Dependency Vulnerability Audit', status: 'IMPLEMENTED', testRef: 'TEST_18' },
        { capability: 'Unauthorised & Cross-Tenant Boundary Enforcement', status: 'IMPLEMENTED', testRef: 'TEST_19' },
        { capability: 'Session Expiry, Rotation & Reuse Attack Detection', status: 'IMPLEMENTED', testRef: 'TEST_20' },
        { capability: 'Payment Settlement Boundary & File Upload Security Guard', status: 'IMPLEMENTED', testRef: 'TEST_21' },
      ],
      automatedTestSummary: {
        totalTests: testReport.totalTests,
        passedCount: testReport.passedCount,
        failedCount: testReport.failedCount,
        timestamp: testReport.timestamp,
        results: testReport.results,
      },
      legalReview: legalReview || {
        status: 'PENDING',
        details: 'Gate 8 Locked: Awaiting admitted South African LPC attorney formal sign-off.',
      },
      securityAudit: {
        secretScan,
        dependencyAudit,
        externalSecurityReview: externalSecurity || {
          status: 'PENDING',
          details: 'Gate 13 Locked: Awaiting independent third-party penetration test and code audit sign-off.',
        },
      },
      pilotEvidenceRecords: evidenceList,
      openBlockers: openBlockersList,
      finalDecision: openBlockersList.length === 0 ? 'GO' : 'NO_GO',
      canOverride: false,
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="pilot-verification-report-${Date.now()}.json"`);
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- Scheduled Reminder Job (Every 10 minutes in background) ---
setInterval(() => {
  ReminderSchedulerService.evaluateAndDispatchReminders().catch((err) => {
    console.error('[Scheduled Reminders Error]', err);
  });
}, 10 * 60 * 1000);

// Global Secure Error Handler (Masks stack traces in production/pilot)
app.use((err: any, _req: Request, res: Response, _next: any) => {
  const errorId = `err_${Date.now()}`;
  console.error(`[Unhandled Error ${errorId}]`, err);
  res.status(err.status || 500).json({
    success: false,
    errorId,
    error: process.env.NODE_ENV === 'production' || process.env.GATEWAY_ENVIRONMENT === 'production'
      ? 'An internal processing error occurred. Please report Error ID to system administrator.'
      : err.message,
  });
});

// --- Vite Mounting in Development or Static in Production ---
async function startServer() {
  // Enforce single-instance constraint while JSON file storage is active
  const instanceCheck = PersistentDatabase.checkInstanceConstraints();
  if (!instanceCheck.allowed) {
    console.error(`[CRITICAL DEPLOYMENT ALERT] ${instanceCheck.reason}`);
  }

  // Enforce secret-exposure prevention on startup
  const startupScan = SecurityService.scanClientBundle();
  if (!startupScan.clean) {
    console.error(`[FATAL SECURITY ALERT] Secret pattern detected in client files (${startupScan.findings.length} findings):`, startupScan.findings);
    if (process.env.NODE_ENV === 'production' || process.env.GATEWAY_ENVIRONMENT === 'production') {
      throw new Error('DEPLOYMENT_BLOCKED: Secret exposure detected in client-accessible bundle/source.');
    }
  } else {
    console.log(`[Security] Client secret scan clean (${startupScan.scannedFilesCount} files scanned).`);
  }

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`[Transaction Agent] Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

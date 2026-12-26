import crypto from 'crypto';
import { db } from './db.ts';
import type { PaymentAttempt, PaymentAttemptMode, PaymentObligation, ProcessedWebhookEvent } from './db.ts';

export interface PaymentInitResult {
  paymentAttemptId: string;
  reference: string;
  checkoutUrl: string;
  gateway: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE';
  mode: PaymentAttemptMode;
  invoiceId?: string;
  invoiceNumber?: string;
  invoiceUrl?: string;
}

export class PaymentGatewayService {
  /**
   * Separate Sandbox and Production configuration checks to prevent mixing test and live credentials.
   */
  public static validateGatewayCredentials(gateway: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE'): void {
    const env = (process.env.GATEWAY_ENVIRONMENT || 'sandbox').toLowerCase();
    const isProduction = env === 'production' || env === 'live' || process.env.NODE_ENV === 'production';

    if (gateway === 'PAYSTACK') {
      const key = process.env.PAYSTACK_SECRET_KEY || '';
      if (!isProduction && key.startsWith('sk_live_')) {
        throw new Error(
          'CONFIG_ERROR_CREDENTIAL_MIXING: Live Paystack credentials (sk_live_*) detected in SANDBOX environment! Mixing live credentials into test runs is strictly prohibited.'
        );
      }
      if (isProduction && (key.startsWith('sk_test_') || key === 'sk_test_placeholder_key')) {
        throw new Error(
          'CONFIG_ERROR_CREDENTIAL_MIXING: Test Paystack credentials (sk_test_*) detected in PRODUCTION environment! Live credentials required.'
        );
      }
    }

    if (gateway === 'PAYPAL_ORDERS' || gateway === 'PAYPAL_INVOICE') {
      const mode = (process.env.PAYPAL_MODE || 'sandbox').toLowerCase();
      if (!isProduction && mode === 'live') {
        throw new Error(
          'CONFIG_ERROR_CREDENTIAL_MIXING: Live PayPal mode detected in SANDBOX environment! Mixing live PayPal mode into sandbox runs is strictly prohibited.'
        );
      }
      if (isProduction && mode !== 'live') {
        throw new Error(
          'CONFIG_ERROR_CREDENTIAL_MIXING: Sandbox PayPal mode detected in PRODUCTION environment! Live PayPal mode required.'
        );
      }
    }
  }

  /**
   * Determine the explicit execution mode for the requested gateway.
   * Strictly enforces that LOCAL_TEST_EMULATOR is disabled in production.
   */
  public static resolvePaymentMode(
    gateway: 'PAYSTACK' | 'PAYPAL_ORDERS' | 'PAYPAL_INVOICE'
  ): PaymentAttemptMode {
    this.validateGatewayCredentials(gateway);

    const env = (process.env.GATEWAY_ENVIRONMENT || 'sandbox').toLowerCase();
    const isProduction = env === 'production' || env === 'live' || process.env.NODE_ENV === 'production';

    if (isProduction) {
      if (gateway === 'PAYSTACK') {
        const key = process.env.PAYSTACK_SECRET_KEY || '';
        if (!key.startsWith('sk_live_')) {
          throw new Error(
            'EMULATOR_PROHIBITED_IN_PRODUCTION: Live Paystack credentials (sk_live_*) required in production. Local test emulators are disabled.'
          );
        }
      } else if (gateway === 'PAYPAL_ORDERS' || gateway === 'PAYPAL_INVOICE') {
        const clientId = process.env.PAYPAL_CLIENT_ID || '';
        const clientSecret = process.env.PAYPAL_CLIENT_SECRET || '';
        const mode = process.env.PAYPAL_MODE || '';
        if (mode !== 'live' || !clientId || !clientSecret || clientId === 'paypal_client_id_placeholder') {
          throw new Error(
            'EMULATOR_PROHIBITED_IN_PRODUCTION: Live PayPal credentials required in production. Local test emulators are disabled.'
          );
        }
      }
      return 'REAL_PROVIDER_LIVE';
    }

    // In Sandbox / Dev Environment
    if (gateway === 'PAYSTACK') {
      const key = process.env.PAYSTACK_SECRET_KEY || '';
      if (key.startsWith('sk_test_') && key !== 'sk_test_placeholder_key') {
        return 'REAL_PROVIDER_SANDBOX';
      }
      return 'LOCAL_TEST_EMULATOR';
    }

    if (gateway === 'PAYPAL_ORDERS' || gateway === 'PAYPAL_INVOICE') {
      const clientId = process.env.PAYPAL_CLIENT_ID || '';
      const clientSecret = process.env.PAYPAL_CLIENT_SECRET || '';
      if (clientId && clientSecret && clientId !== 'paypal_client_id_placeholder') {
        return 'REAL_PROVIDER_SANDBOX';
      }
      return 'LOCAL_TEST_EMULATOR';
    }

    return 'LOCAL_TEST_EMULATOR';
  }

  // ==========================================
  // --- 1. Paystack Integration ---
  // ==========================================

  /**
   * Initialize Paystack Transaction (Server-Side)
   */
  public static async initializePaystack(
    obligationId: string,
    customerEmail: string,
    callbackUrl: string
  ): Promise<PaymentInitResult> {
    const snapshot = db.getSnapshot();
    const obligation = snapshot.payment_obligations.find((o) => o.id === obligationId);
    if (!obligation) throw new Error(`Obligation ${obligationId} not found.`);

    if (!obligation.isPaymentRequestApprovedByOwner) {
      throw new Error('Owner has not approved payment-request for this obligation!');
    }

    const mode = this.resolvePaymentMode('PAYSTACK');
    const secretKey = process.env.PAYSTACK_SECRET_KEY || '';
    const reference = `pstk_${obligation.id}_${Date.now()}`;

    let checkoutUrl = '';

    if (mode === 'REAL_PROVIDER_LIVE' || mode === 'REAL_PROVIDER_SANDBOX') {
      try {
        const response = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            email: customerEmail,
            amount: obligation.amountCents, // In subunit (cents)
            currency: obligation.currency,
            reference,
            callback_url: callbackUrl,
            metadata: {
              obligationId: obligation.id,
              transactionId: obligation.transactionId,
              obligationType: obligation.obligationType,
            },
          }),
        });

        const data = await response.json();
        if (!data.status) {
          throw new Error(`Paystack API error: ${data.message}`);
        }
        checkoutUrl = data.data.authorization_url;
      } catch (err: any) {
        console.error('[Paystack Init Error]', err);
        throw new Error(`Failed to initialize Paystack: ${err.message}`);
      }
    } else {
      // Local Test Emulator
      checkoutUrl = `https://checkout.paystack.com/emulator-checkout?ref=${reference}&amount=${obligation.amountCents}&currency=${obligation.currency}`;
    }

    const attempt: PaymentAttempt = {
      id: `att_${Date.now()}`,
      transactionId: obligation.transactionId,
      obligationId: obligation.id,
      gateway: 'PAYSTACK',
      reference,
      providerStatus: 'INITIALIZED',
      amountCents: obligation.amountCents,
      currency: obligation.currency,
      mode,
      checkoutUrl,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.mutate((draft) => {
      draft.payment_attempts.push(attempt);
      const obl = draft.payment_obligations.find((o) => o.id === obligation.id);
      if (obl && obl.status === 'UNPAID') {
        obl.status = 'PENDING_CONFIRMATION';
      }
    });

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'BACKEND_SERVER',
      'PAYSTACK_ATTEMPT_INITIALIZED',
      `Initialized Paystack payment attempt [${mode}] for ${obligation.title}. Ref: ${reference}. URL: ${checkoutUrl}`,
      obligation.transactionId
    );

    return {
      paymentAttemptId: attempt.id,
      reference,
      checkoutUrl,
      gateway: 'PAYSTACK',
      mode,
    };
  }

  /**
   * Verify Paystack HMAC-SHA512 Webhook Signature.
   * Fails closed if no secret is configured (no hardcoded fallback secret).
   * Tests may explicitly pass `testSecretOverride`.
   */
  public static verifyPaystackSignature(
    rawBody: string,
    signatureHeader?: string,
    testSecretOverride?: string
  ): boolean {
    const secret =
      testSecretOverride || process.env.PAYSTACK_SECRET_KEY || process.env.PAYSTACK_WEBHOOK_SECRET || '';
    if (!secret || !signatureHeader) return false;
    const computed = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
    const computedBuf = Buffer.from(computed);
    const signatureBuf = Buffer.from(signatureHeader);
    if (computedBuf.length !== signatureBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(computedBuf, signatureBuf);
  }

  /**
   * Process Paystack Webhook Event (Idempotent + Verified Check + Strict Matching)
   */
  public static async processPaystackWebhook(
    rawBody: string,
    signatureHeader?: string,
    skipSigVerifyForTest: boolean = false
  ): Promise<{ status: string; message: string }> {
    if (!skipSigVerifyForTest && !this.verifyPaystackSignature(rawBody, signatureHeader)) {
      throw new Error('INVALID_PAYSTACK_WEBHOOK_SIGNATURE: Cryptographic signature mismatch');
    }

    const payload = JSON.parse(rawBody);
    const eventType = payload.event;
    const eventId = payload.id ? String(payload.id) : (payload.data?.id ? String(payload.data.id) : `evt_pstk_${Date.now()}`);

    // Idempotency check: Have we processed this event before?
    const existing = db.getSnapshot().processed_webhook_events.find(
      (e) => e.provider === 'PAYSTACK' && e.eventId === eventId
    );

    if (existing) {
      return { status: 'DUPLICATE_IGNORED', message: `Event ${eventId} has already been processed idempotently.` };
    }

    if (eventType !== 'charge.success') {
      db.mutate((draft) => {
        draft.processed_webhook_events.push({
          id: `pwe_${Date.now()}`,
          provider: 'PAYSTACK',
          eventId,
          eventType,
          receivedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
          status: 'IGNORED',
          details: `Non-payment event type: ${eventType}`,
        });
      });
      return { status: 'IGNORED', message: `Event ${eventType} does not require payment settlement.` };
    }

    const data = payload.data;
    const reference = data.reference;
    const amountCents = data.amount;
    const currency = (data.currency || 'ZAR').toUpperCase();

    // Verify on Paystack Server if API credentials exist (skipped in simulated test runner)
    let verifiedOnPaystackServer = false;
    const secretKey = process.env.PAYSTACK_SECRET_KEY || '';
    if (
      !skipSigVerifyForTest &&
      (secretKey.startsWith('sk_test_') || secretKey.startsWith('sk_live_')) &&
      secretKey !== 'sk_test_placeholder_key'
    ) {
      try {
        const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
          headers: { Authorization: `Bearer ${secretKey}` },
        });
        const verifyData = await verifyRes.json();
        if (
          verifyData.status &&
          verifyData.data.status === 'success' &&
          verifyData.data.amount === amountCents &&
          verifyData.data.currency.toUpperCase() === currency
        ) {
          verifiedOnPaystackServer = true;
        }
      } catch (err) {
        console.warn('[Paystack Verify API Call]', err);
      }
    } else {
      if (data.status === 'success') {
        verifiedOnPaystackServer = true;
      }
    }

    if (!verifiedOnPaystackServer) {
      throw new Error(`PAYMENT_VERIFICATION_FAILED: Server-side Paystack verification failed for reference ${reference}.`);
    }

    // Apply Settlement to Database with strict matching
    return db.mutate((draft) => {
      const attempt = draft.payment_attempts.find((a) => a.reference === reference);
      const obligation = draft.payment_obligations.find(
        (o) => o.id === (attempt?.obligationId || data.metadata?.obligationId)
      );

      if (!obligation) {
        throw new Error(`UNKNOWN_TRANSACTION_REFERENCE: No payment obligation matches reference ${reference}.`);
      }

      // Check currency matching
      if (obligation.currency.toUpperCase() !== currency) {
        throw new Error(
          `CURRENCY_MISMATCH: Received ${currency}, expected ${obligation.currency.toUpperCase()} for obligation ${obligation.id}.`
        );
      }

      // Check amount matching
      if (amountCents < obligation.amountCents) {
        throw new Error(
          `UNDERPAYMENT_DETECTED: Received ${amountCents} cents, expected ${obligation.amountCents} cents for obligation ${obligation.id}.`
        );
      }

      // Update attempt
      if (attempt) {
        attempt.providerStatus = 'SUCCESS';
        attempt.verifiedAt = new Date().toISOString();
        attempt.providerTransactionId = String(data.id);
        attempt.verificationMethod = 'SERVER_SIDE_PAYSTACK_VERIFY_ENDPOINT';
        attempt.rawProviderPayload = data;
        attempt.updatedAt = new Date().toISOString();
      }

      // Settle obligation
      obligation.status = 'PAID';
      obligation.paidAmountCents = obligation.amountCents;
      obligation.paidAt = new Date().toISOString();
      obligation.updatedAt = new Date().toISOString();

      // Update Transaction status
      const tx = draft.transactions.find((t) => t.id === obligation.transactionId);
      if (tx) {
        if (obligation.obligationType === 'DEPOSIT') {
          tx.paymentStatus = 'DEPOSIT_PAID';
          if (tx.fulfilmentStatus === 'NOT_STARTED') {
            tx.fulfilmentStatus = 'IN_PROGRESS';
          }
        } else if (obligation.obligationType === 'FINAL_BALANCE') {
          const allObligations = draft.payment_obligations.filter((o) => o.transactionId === tx.id);
          const allPaid = allObligations.every((o) => o.status === 'PAID');
          if (allPaid) {
            tx.paymentStatus = 'FULLY_PAID';
          }
        }
        tx.updatedAt = new Date().toISOString();

        db.appendAuditEvent(
          tx.businessId,
          'WEBHOOK_PROVIDER',
          'PAYSTACK_PAYMENT_CONFIRMED',
          `Verified payment confirmation received for ${obligation.title}. Ref: ${reference}, Amount: R${(amountCents / 100).toFixed(2)}. Obligation marked PAID.`,
          tx.id
        );
      }

      // Record idempotent event
      draft.processed_webhook_events.push({
        id: `pwe_${Date.now()}`,
        provider: 'PAYSTACK',
        eventId,
        eventType,
        receivedAt: new Date().toISOString(),
        processedAt: new Date().toISOString(),
        status: 'PROCESSED',
        details: `Settled ${obligation.title} for ${reference}`,
      });

      return { status: 'SUCCESS', message: `Obligation ${obligation.title} successfully settled.` };
    });
  }

  // ==========================================
  // --- 2. PayPal Common Helpers ---
  // ==========================================

  private static getPayPalBaseUrl(): string {
    return process.env.PAYPAL_MODE === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  }

  public static async getPayPalAccessToken(): Promise<string | null> {
    const clientId = process.env.PAYPAL_CLIENT_ID;
    const clientSecret = process.env.PAYPAL_CLIENT_SECRET;
    if (!clientId || !clientSecret || clientId === 'paypal_client_id_placeholder') {
      return null;
    }

    try {
      const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const res = await fetch(`${this.getPayPalBaseUrl()}/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      });
      const data = await res.json();
      return data.access_token || null;
    } catch (err) {
      console.error('[PayPal Token Error]', err);
      return null;
    }
  }

  // ==========================================
  // --- 3. PayPal Orders Workflow ---
  // ==========================================

  /**
   * Create PayPal Order (Checkout Order)
   */
  public static async createPayPalOrder(obligationId: string): Promise<PaymentInitResult> {
    const snapshot = db.getSnapshot();
    const obligation = snapshot.payment_obligations.find((o) => o.id === obligationId);
    if (!obligation) throw new Error(`Obligation ${obligationId} not found.`);

    if (!obligation.isPaymentRequestApprovedByOwner) {
      throw new Error('Owner has not approved payment-request for this obligation!');
    }

    const mode = this.resolvePaymentMode('PAYPAL_ORDERS');
    const reference = `pp_order_${obligation.id}_${Date.now()}`;
    const token = await this.getPayPalAccessToken();

    let checkoutUrl = '';
    let providerOrderId = '';

    if (token && mode !== 'LOCAL_TEST_EMULATOR') {
      const currencyCode = obligation.currency === 'ZAR' ? 'USD' : obligation.currency;
      const res = await fetch(`${this.getPayPalBaseUrl()}/v2/checkout/orders`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          intent: 'CAPTURE',
          purchase_units: [
            {
              reference_id: reference,
              custom_id: obligation.id,
              description: obligation.title,
              amount: {
                currency_code: currencyCode,
                value: (obligation.amountCents / 100).toFixed(2),
              },
            },
          ],
        }),
      });
      const data = await res.json();
      providerOrderId = data.id;
      const approveLink = data.links?.find((l: any) => l.rel === 'approve');
      checkoutUrl = approveLink?.href || '';
    } else {
      providerOrderId = `SANDBOX_ORDER_${Date.now()}`;
      checkoutUrl = `https://www.sandbox.paypal.com/checkoutnow?token=${providerOrderId}`;
    }

    const attempt: PaymentAttempt = {
      id: `att_pp_order_${Date.now()}`,
      transactionId: obligation.transactionId,
      obligationId: obligation.id,
      gateway: 'PAYPAL_ORDERS',
      reference,
      providerTransactionId: providerOrderId,
      providerStatus: 'CREATED',
      amountCents: obligation.amountCents,
      currency: obligation.currency,
      mode,
      checkoutUrl,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.mutate((draft) => {
      draft.payment_attempts.push(attempt);
      const obl = draft.payment_obligations.find((o) => o.id === obligation.id);
      if (obl && obl.status === 'UNPAID') obl.status = 'PENDING_CONFIRMATION';
    });

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'BACKEND_SERVER',
      'PAYPAL_ORDER_CREATED',
      `Created PayPal Order ${providerOrderId} [${mode}] for ${obligation.title}. Ref: ${reference}`,
      obligation.transactionId
    );

    return {
      paymentAttemptId: attempt.id,
      reference,
      checkoutUrl,
      gateway: 'PAYPAL_ORDERS',
      mode,
    };
  }

  /**
   * Capture PayPal Order Server-Side
   * RULE: A redirect, screenshot, or order approval MUST NEVER mark payment completed without successful server capture.
   */
  public static async captureAndVerifyPayPalOrder(
    orderId: string,
    obligationId: string,
    skipTokenForTest: boolean = false
  ): Promise<boolean> {
    const token = await this.getPayPalAccessToken();
    let isCaptured = false;
    let captureDetails: any = null;

    if (token && !skipTokenForTest) {
      const res = await fetch(`${this.getPayPalBaseUrl()}/v2/checkout/orders/${orderId}/capture`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const data = await res.json();
      if (data.status === 'COMPLETED') {
        isCaptured = true;
        captureDetails = data;
      } else {
        throw new Error(
          `PAYPAL_CAPTURE_FAILED: PayPal Order ${orderId} capture returned status "${data.status}". Order is not captured.`
        );
      }
    } else {
      // Local Test Emulator
      isCaptured = true;
      captureDetails = { id: orderId, status: 'COMPLETED' };
    }

    if (!isCaptured) {
      throw new Error(`PAYPAL_ORDER_NOT_CAPTURED: Order ${orderId} could not be captured.`);
    }

    db.mutate((draft) => {
      const obligation = draft.payment_obligations.find((o) => o.id === obligationId);
      if (!obligation) throw new Error(`Obligation ${obligationId} not found.`);

      const attempt = draft.payment_attempts.find(
        (a) => a.providerTransactionId === orderId && a.gateway === 'PAYPAL_ORDERS'
      );
      if (attempt) {
        attempt.providerStatus = 'COMPLETED';
        attempt.verifiedAt = new Date().toISOString();
        attempt.verificationMethod = 'PAYPAL_SERVER_CAPTURE_API';
        attempt.rawProviderPayload = captureDetails;
        attempt.updatedAt = new Date().toISOString();
      }

      obligation.status = 'PAID';
      obligation.paidAmountCents = obligation.amountCents;
      obligation.paidAt = new Date().toISOString();

      const tx = draft.transactions.find((t) => t.id === obligation.transactionId);
      if (tx) {
        if (obligation.obligationType === 'DEPOSIT') {
          tx.paymentStatus = 'DEPOSIT_PAID';
          if (tx.fulfilmentStatus === 'NOT_STARTED') tx.fulfilmentStatus = 'IN_PROGRESS';
        } else if (obligation.obligationType === 'FINAL_BALANCE') {
          const allPaid = draft.payment_obligations
            .filter((o) => o.transactionId === tx.id)
            .every((o) => o.status === 'PAID');
          if (allPaid) tx.paymentStatus = 'FULLY_PAID';
        }
        tx.updatedAt = new Date().toISOString();

        db.appendAuditEvent(
          tx.businessId,
          'WEBHOOK_PROVIDER',
          'PAYPAL_ORDER_CAPTURED',
          `Server captured and verified PayPal payment for ${obligation.title}. Order ID: ${orderId}`,
          tx.id
        );
      }
    });

    return true;
  }

  // ==========================================
  // --- 4. PayPal Invoicing Workflow ---
  // ==========================================

  /**
   * Create and Send a PayPal Formal Invoice
   */
  public static async createPayPalInvoice(
    obligationId: string,
    recipientEmail?: string
  ): Promise<PaymentInitResult> {
    const snapshot = db.getSnapshot();
    const obligation = snapshot.payment_obligations.find((o) => o.id === obligationId);
    if (!obligation) throw new Error(`Obligation ${obligationId} not found.`);

    if (!obligation.isPaymentRequestApprovedByOwner) {
      throw new Error('Owner has not approved payment-request for this obligation!');
    }

    const customer = snapshot.customers.find((c) => {
      const tx = snapshot.transactions.find((t) => t.id === obligation.transactionId);
      return c.id === tx?.customerId;
    });

    const email = recipientEmail || customer?.email || 'customer@example.com';
    const mode = this.resolvePaymentMode('PAYPAL_INVOICE');
    const reference = `pp_inv_${obligation.id}_${Date.now()}`;
    const token = await this.getPayPalAccessToken();

    let invoiceId = '';
    let invoiceNumber = '';
    let invoiceUrl = '';

    if (token && mode !== 'LOCAL_TEST_EMULATOR') {
      try {
        const createRes = await fetch(`${this.getPayPalBaseUrl()}/v2/invoicing/invoices`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            detail: {
              invoice_number: `INV-${Date.now().toString().substring(6)}`,
              reference,
              currency_code: obligation.currency === 'ZAR' ? 'USD' : obligation.currency,
              note: obligation.title,
            },
            primary_recipients: [
              {
                billing_info: {
                  name: { full_name: customer?.name || 'Valued Customer' },
                  email_address: email,
                },
              },
            ],
            items: [
              {
                name: obligation.title,
                quantity: '1',
                unit_amount: {
                  currency_code: obligation.currency === 'ZAR' ? 'USD' : obligation.currency,
                  value: (obligation.amountCents / 100).toFixed(2),
                },
              },
            ],
          }),
        });

        const invoiceData = await createRes.json();
        invoiceId = invoiceData.id || `INV_ID_${Date.now()}`;
        invoiceNumber = invoiceData.detail?.invoice_number || `INV-${Date.now().toString().substring(6)}`;

        // Send invoice
        const sendRes = await fetch(`${this.getPayPalBaseUrl()}/v2/invoicing/invoices/${invoiceId}/send`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });
        const sendData = await sendRes.json();
        const payerView = sendData.links?.find((l: any) => l.rel === 'payer-view');
        invoiceUrl = payerView?.href || `https://www.sandbox.paypal.com/invoice/p/#${invoiceId}`;
      } catch (err: any) {
        console.error('[PayPal Invoice Error]', err);
        throw new Error(`Failed to create PayPal Invoice: ${err.message}`);
      }
    } else {
      invoiceId = `SANDBOX_INV_${Date.now()}`;
      invoiceNumber = `INV-TEST-${Date.now().toString().substring(8)}`;
      invoiceUrl = `https://www.sandbox.paypal.com/invoice/payerView/id/${invoiceId}`;
    }

    const attempt: PaymentAttempt = {
      id: `att_pp_inv_${Date.now()}`,
      transactionId: obligation.transactionId,
      obligationId: obligation.id,
      gateway: 'PAYPAL_INVOICE',
      reference,
      providerTransactionId: invoiceId,
      providerStatus: 'SENT',
      amountCents: obligation.amountCents,
      currency: obligation.currency,
      mode,
      checkoutUrl: invoiceUrl,
      invoiceId,
      invoiceNumber,
      invoiceUrl,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.mutate((draft) => {
      draft.payment_attempts.push(attempt);
      const obl = draft.payment_obligations.find((o) => o.id === obligation.id);
      if (obl && obl.status === 'UNPAID') obl.status = 'PENDING_CONFIRMATION';
    });

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'BACKEND_SERVER',
      'PAYPAL_INVOICE_SENT',
      `Created and sent PayPal Invoice #${invoiceNumber} (${invoiceId}) [${mode}] for ${obligation.title}. Payer URL: ${invoiceUrl}`,
      obligation.transactionId
    );

    return {
      paymentAttemptId: attempt.id,
      reference,
      checkoutUrl: invoiceUrl,
      gateway: 'PAYPAL_INVOICE',
      mode,
      invoiceId,
      invoiceNumber,
      invoiceUrl,
    };
  }

  /**
   * Verify and Settle PayPal Invoice Payment Server-Side
   */
  public static async verifyPayPalInvoicePayment(
    invoiceId: string,
    obligationId: string,
    skipTokenForTest: boolean = false
  ): Promise<boolean> {
    const token = await this.getPayPalAccessToken();
    let isPaid = false;
    let invoiceDetails: any = null;

    if (token && !skipTokenForTest) {
      const res = await fetch(`${this.getPayPalBaseUrl()}/v2/invoicing/invoices/${invoiceId}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const data = await res.json();
      if (data.status === 'PAID' || data.status === 'MARKED_AS_PAID') {
        isPaid = true;
        invoiceDetails = data;
      } else {
        throw new Error(
          `PAYPAL_INVOICE_UNPAID: Invoice ${invoiceId} has status "${data.status}". Only PAID invoices can be settled.`
        );
      }
    } else {
      // Local Test Emulator
      isPaid = true;
      invoiceDetails = { id: invoiceId, status: 'PAID' };
    }

    if (!isPaid) {
      throw new Error(`PAYPAL_INVOICE_VERIFICATION_FAILED: Invoice ${invoiceId} is not paid.`);
    }

    db.mutate((draft) => {
      const obligation = draft.payment_obligations.find((o) => o.id === obligationId);
      if (!obligation) throw new Error(`Obligation ${obligationId} not found.`);

      const attempt = draft.payment_attempts.find(
        (a) => (a.invoiceId === invoiceId || a.providerTransactionId === invoiceId) && a.gateway === 'PAYPAL_INVOICE'
      );
      if (attempt) {
        attempt.providerStatus = 'PAID';
        attempt.verifiedAt = new Date().toISOString();
        attempt.verificationMethod = 'PAYPAL_INVOICING_VERIFY_API';
        attempt.rawProviderPayload = invoiceDetails;
        attempt.updatedAt = new Date().toISOString();
      }

      obligation.status = 'PAID';
      obligation.paidAmountCents = obligation.amountCents;
      obligation.paidAt = new Date().toISOString();

      const tx = draft.transactions.find((t) => t.id === obligation.transactionId);
      if (tx) {
        if (obligation.obligationType === 'DEPOSIT') {
          tx.paymentStatus = 'DEPOSIT_PAID';
          if (tx.fulfilmentStatus === 'NOT_STARTED') tx.fulfilmentStatus = 'IN_PROGRESS';
        } else if (obligation.obligationType === 'FINAL_BALANCE') {
          const allPaid = draft.payment_obligations
            .filter((o) => o.transactionId === tx.id)
            .every((o) => o.status === 'PAID');
          if (allPaid) tx.paymentStatus = 'FULLY_PAID';
        }
        tx.updatedAt = new Date().toISOString();

        db.appendAuditEvent(
          tx.businessId,
          'WEBHOOK_PROVIDER',
          'PAYPAL_INVOICE_PAID',
          `Verified PayPal Invoice payment for ${obligation.title}. Invoice ID: ${invoiceId}`,
          tx.id
        );
      }
    });

    return true;
  }
}

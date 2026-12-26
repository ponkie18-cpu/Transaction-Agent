import { db } from './db.ts';
import type { Message, Customer } from './db.ts';

/**
 * WhatsApp Integration - Separated Future Module
 *
 * NOTE: Automated WhatsApp messaging is currently NOT connected.
 * The business does not yet have Meta developer / WhatsApp Cloud API credentials.
 * This module cleanly queues all customer communications as pending outbound
 * messages with status 'NOT_CONNECTED', generating pre-formatted copyable text
 * and links for the business owner to copy and send manually.
 */
export class WhatsAppService {
  public static readonly isConfigured: boolean = false;
  public static readonly statusNotice: string =
    'WhatsApp messaging is not connected. No automated WhatsApp messages will be sent. Messages and links are saved as copyable text for manual dispatch.';

  /**
   * Queue a pending outbound message when WhatsApp is disconnected.
   * Ensures no external API call is made and prepares copyable text for the owner.
   */
  public static queuePendingOutboundMessage(params: {
    toPhone: string;
    text: string;
    transactionId?: string;
    actionLink?: string;
    messageType?: 'OFFER_DISPATCH' | 'CLARIFICATION_QUESTION' | 'PAYMENT_LINK' | 'PAYMENT_REMINDER' | 'MANUAL';
  }): Message {
    const { toPhone, text, transactionId, actionLink, messageType = 'MANUAL' } = params;

    const messageRecord: Message = {
      id: `msg_out_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      businessId: 'biz_apex_solar_01',
      providerMessageId: `manual_pending_${Date.now()}`,
      channel: 'WHATSAPP',
      direction: 'OUTBOUND',
      from: 'Apex Energy (Manual Dispatch)',
      to: toPhone || 'Customer',
      text,
      isForwarded: false,
      matchedTransactionId: transactionId,
      matchingStatus: 'MATCHED',
      requiresVerification: false,
      deliveryStatus: 'NOT_CONNECTED',
      copyableText: actionLink ? `${text}\n\nLink: ${actionLink}` : text,
      actionLink,
      timestamp: new Date().toISOString(),
    };

    db.mutate((draft) => {
      draft.messages.push(messageRecord);
    });

    db.appendAuditEvent(
      'biz_apex_solar_01',
      'OWNER',
      'OUTBOUND_MESSAGE_QUEUED_NOT_CONNECTED',
      `Queued pending ${messageType} message for ${toPhone}. WhatsApp is disconnected; message prepared as copyable text.`,
      transactionId
    );

    return messageRecord;
  }

  /**
   * Safe wrapper that replaces direct WhatsApp dispatch.
   * Never calls WhatsApp APIs or Meta Graph endpoints while disconnected.
   */
  public static async sendWhatsAppMessage(
    toPhone: string,
    text: string,
    transactionId?: string,
    actionLink?: string
  ): Promise<{ messageId: string; status: string; copyableText: string }> {
    const queued = this.queuePendingOutboundMessage({
      toPhone,
      text,
      transactionId,
      actionLink,
      messageType: 'MANUAL',
    });

    return {
      messageId: queued.id,
      status: 'NOT_CONNECTED',
      copyableText: queued.copyableText || queued.text,
    };
  }

  /**
   * Manual Enquiry Intake: Records incoming customer enquiry from pasted transcript,
   * screenshot text, or manual owner entry.
   */
  public static recordManualEnquiry(params: {
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    customerAddress?: string;
    customerCountry?: string;
    customerCurrency?: string;
    rawEnquiryText: string;
    intakeSource?: 'PASTED_TEXT' | 'TRANSCRIPT' | 'SCREENSHOT_OCR' | 'PHONE_CALL';
  }): { customer: Customer; message: Message } {
    const {
      customerName,
      customerPhone,
      customerEmail = '',
      customerAddress = '',
      customerCountry = 'South Africa',
      customerCurrency = 'ZAR',
      rawEnquiryText,
      intakeSource = 'PASTED_TEXT',
    } = params;

    const normalizedPhone = customerPhone.startsWith('+') ? customerPhone : `+${customerPhone.replace(/\D/g, '')}`;

    return db.mutate((draft) => {
      let customer = draft.customers.find(
        (c) => c.phoneNumber.replace(/\D/g, '') === normalizedPhone.replace(/\D/g, '')
      );

      const now = new Date().toISOString();

      if (customer) {
        // Update existing customer profile
        customer.name = customerName || customer.name;
        if (customerEmail) customer.email = customerEmail;
        if (customerAddress) customer.address = customerAddress;
        if (customerCountry) customer.country = customerCountry;
        if (customerCurrency) customer.preferredCurrency = customerCurrency;
        customer.updatedAt = now;
      } else {
        // Create new customer record
        customer = {
          id: `cust_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          businessId: 'biz_apex_solar_01',
          name: customerName || 'New Customer',
          phoneNumber: normalizedPhone,
          email: customerEmail || `${normalizedPhone.replace(/\D/g, '')}@customer.local`,
          address: customerAddress,
          country: customerCountry,
          preferredCurrency: customerCurrency,
          optOutReminders: false,
          messagingConsent: true,
          createdAt: now,
          updatedAt: now,
        };
        draft.customers.push(customer);
      }

      // Link to active transaction or update customerId
      const activeTx = draft.transactions[0];
      if (activeTx) {
        activeTx.customerId = customer.id;
        activeTx.notes = `Manual intake source: ${intakeSource}. ${rawEnquiryText.substring(0, 100)}`;
        activeTx.updatedAt = now;
      }

      // Record inbound enquiry message
      const inboundMsg: Message = {
        id: `msg_in_${Date.now()}`,
        businessId: 'biz_apex_solar_01',
        providerMessageId: `manual_intake_${Date.now()}`,
        channel: 'MANUAL',
        direction: 'INBOUND',
        from: `${customer.name} (${customer.phoneNumber})`,
        to: 'Apex Energy Office',
        text: rawEnquiryText,
        isForwarded: false,
        matchedTransactionId: activeTx?.id,
        matchingStatus: 'MATCHED',
        requiresVerification: false,
        deliveryStatus: 'NOT_CONNECTED',
        timestamp: now,
      };
      draft.messages.push(inboundMsg);

      db.appendAuditEvent(
        'biz_apex_solar_01',
        'OWNER',
        'MANUAL_ENQUIRY_INTAKE_RECORDED',
        `Recorded manual customer enquiry for ${customer.name} (${customer.phoneNumber}) via ${intakeSource}.`,
        activeTx?.id
      );

      return { customer, message: inboundMsg };
    });
  }

  /**
   * Dormant Meta Webhook Challenge stub for future activation
   */
  public static verifyWebhookChallenge(
    _mode?: string,
    _token?: string,
    challenge?: string
  ): { isValid: boolean; challenge?: string } {
    return { isValid: false, challenge: undefined };
  }

  /**
   * Dormant Meta Webhook intake stub for future activation
   */
  public static processInboundPayload(_payload: any): Message[] {
    return [];
  }
}

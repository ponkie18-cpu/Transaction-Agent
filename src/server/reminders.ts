import { db } from './db.ts';
import { WhatsAppService } from './whatsapp.ts';

export interface ReminderDispatchDecision {
  obligationId: string;
  transactionId: string;
  action: 'DISPATCHED' | 'SKIPPED' | 'REQUIRES_OWNER_APPROVAL';
  reason: string;
}

export class ReminderSchedulerService {
  /**
   * Run Reminder Evaluation Loop across all pending obligations
   */
  public static async evaluateAndDispatchReminders(): Promise<ReminderDispatchDecision[]> {
    const snapshot = db.getSnapshot();
    const decisions: ReminderDispatchDecision[] = [];

    // South Africa Standard Time (SAST is UTC+2)
    const nowUtc = new Date();
    const currentLocalHour = (nowUtc.getUTCHours() + 2) % 24;

    for (const tx of snapshot.transactions) {
      const policy = snapshot.reminder_policies.find((p) => p.transactionId === tx.id);
      const customer = snapshot.customers.find((c) => c.id === tx.customerId);
      const pendingObligations = snapshot.payment_obligations.filter(
        (o) => o.transactionId === tx.id && (o.status === 'UNPAID' || o.status === 'PENDING_CONFIRMATION')
      );

      for (const obligation of pendingObligations) {
        // 1. Paid-Status Check
        if (obligation.status === 'PAID') {
          decisions.push({
            obligationId: obligation.id,
            transactionId: tx.id,
            action: 'SKIPPED',
            reason: 'Obligation is already paid.',
          });
          continue;
        }

        // 2. Dispute or Change-Request Pause Check
        if (
          tx.commercialStatus === 'DISPUTED' ||
          tx.commercialStatus === 'CHANGE_REQUESTED' ||
          policy?.pausedForDisputeOrChange
        ) {
          decisions.push({
            obligationId: obligation.id,
            transactionId: tx.id,
            action: 'SKIPPED',
            reason: 'Reminders paused due to active commercial dispute or change request.',
          });
          continue;
        }

        // 3. Customer Opt-Out Check
        if (customer?.optOutReminders || !customer?.messagingConsent) {
          decisions.push({
            obligationId: obligation.id,
            transactionId: tx.id,
            action: 'SKIPPED',
            reason: 'Customer has opted out of automated reminders or revoked messaging consent.',
          });
          continue;
        }

        // 4. Quiet Hours Check (e.g. 20:00 to 08:00)
        const quietStart = policy?.quietHoursStartLocal ?? 20;
        const quietEnd = policy?.quietHoursEndLocal ?? 8;
        const isQuietHours = currentLocalHour >= quietStart || currentLocalHour < quietEnd;

        if (isQuietHours) {
          decisions.push({
            obligationId: obligation.id,
            transactionId: tx.id,
            action: 'SKIPPED',
            reason: `Quiet hours active (${currentLocalHour}:00 local SAST. Window: ${quietStart}:00 - ${quietEnd}:00).`,
          });
          continue;
        }

        // 5. Frequency Cap Check
        const maxFreqHours = policy?.maxFrequencyHours ?? 24;
        if (policy?.lastReminderSentAt) {
          const hoursSinceLast = (Date.now() - new Date(policy.lastReminderSentAt).getTime()) / (1000 * 60 * 60);
          if (hoursSinceLast < maxFreqHours) {
            decisions.push({
              obligationId: obligation.id,
              transactionId: tx.id,
              action: 'SKIPPED',
              reason: `Frequency cap enforced (${hoursSinceLast.toFixed(1)}h elapsed < ${maxFreqHours}h policy).`,
            });
            continue;
          }
        }

        // 6. Escalation Rule: If reminderCount >= 2 or escalated amount/discount applies, requires Owner Approval!
        const reminderCount = policy?.reminderCount ?? 0;
        if (reminderCount >= 2 && policy?.escalationRequiresApproval) {
          decisions.push({
            obligationId: obligation.id,
            transactionId: tx.id,
            action: 'REQUIRES_OWNER_APPROVAL',
            reason: `Escalation limit reached (${reminderCount} previous reminders sent). Final notice requires owner manual approval.`,
          });
          continue;
        }

        // 7. Verify Payment Request was Owner-Approved
        if (!obligation.isPaymentRequestApprovedByOwner) {
          decisions.push({
            obligationId: obligation.id,
            transactionId: tx.id,
            action: 'SKIPPED',
            reason: 'Owner has not approved payment-request for this obligation yet.',
          });
          continue;
        }

        // All checks passed -> Dispatch polite reminder via WhatsApp
        const reminderText = `Good day ${customer?.name || 'Customer'},\n\nThis is a friendly reminder from Apex Energy regarding the ${obligation.title} of R${(obligation.amountCents / 100).toFixed(2)}, due on ${obligation.dueDate}.\n\nPlease let us know if you need any assistance or another copy of the invoice.`;

        if (customer?.phoneNumber) {
          await WhatsAppService.sendWhatsAppMessage(customer.phoneNumber, reminderText, tx.id);
        }

        // Update Reminder Policy metadata
        db.mutate((draft) => {
          const p = draft.reminder_policies.find((item) => item.transactionId === tx.id);
          if (p) {
            p.lastReminderSentAt = new Date().toISOString();
            p.reminderCount += 1;
          }
        });

        db.appendAuditEvent(
          tx.businessId,
          'BACKEND_SERVER',
          'AUTOMATED_REMINDER_DISPATCHED',
          `Dispatched scheduled payment reminder #${reminderCount + 1} for ${obligation.title} to ${customer?.phoneNumber}.`,
          tx.id
        );

        decisions.push({
          obligationId: obligation.id,
          transactionId: tx.id,
          action: 'DISPATCHED',
          reason: `Dispatched reminder #${reminderCount + 1} successfully.`,
        });
      }
    }

    return decisions;
  }
}

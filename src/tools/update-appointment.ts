import { tool } from '@livekit/agents';
import { z } from 'zod';
import { resolveVerifiedEmail } from '../lib/email-spelling.ts';
import { logger } from '../lib/logger.ts';
import type { BusinessContext } from '../models/business.ts';
import type { BookingService } from '../services/booking-service.ts';
import { recordToolMetric } from '../services/metrics-service.ts';

export const updateAppointmentParameters = z.object({
  bookingId: z
    .string()
    .min(1)
    .describe('The Booking ID (e.g. BK001, BK039) or UUID of the appointment to update.'),
  verificationHint: z
    .string()
    .min(3)
    .optional()
    .describe(
      'Caller name or phone number on file for privacy verification when updating an appointment from a previous call.',
    ),
  customerName: z
    .string()
    .min(1)
    .optional()
    .describe('Corrected caller name (for example, after confirming spelling).'),
  phone: z
    .string()
    .min(7)
    .optional()
    .describe('Corrected caller phone number.'),
  customerEmail: z
    .string()
    .optional()
    .describe('Corrected or newly provided caller email address for confirmation email.'),
  spelledEmailLetters: z
    .string()
    .optional()
    .describe(
      'Exact letter-by-letter spelling of the updated email handle or full email as spoken by the caller (e.g. "j o h n dot d o e at gmail dot com"), with NO autocorrection.',
    ),
  address: z
    .string()
    .optional()
    .describe('Corrected service street address or city.'),
  reason: z
    .string()
    .min(1)
    .optional()
    .describe('Corrected service reason or note.'),
  callerConfirmedDetails: z
    .boolean()
    .describe(
      'Set false first to prepare a draft readback once ALL requested edits are collected. Set true ONLY AFTER reading back all updated details once and receiving explicit caller confirmation.',
    ),
});

export function createUpdateAppointmentTool(
  context: BusinessContext,
  bookingService: BookingService,
) {
  let pendingDraft: {
    fingerprint: string;
    userTurnCountAtDraft: number;
  } | null = null;

  return tool({
    name: 'updateAppointment',

    description: `
      Update details (customerName, phone, customerEmail, address, or reason) of an already-booked appointment
      using its Booking ID (e.g. BK001) or UUID, even in a new/follow-up call (pass verificationHint with caller name or phone).
      BATCH ALL EDITS: Collect every field the caller wants to change first, then call once with callerConfirmedDetails: false
      (passing spelledEmailLetters verbatim whenever email is updated, with NO autocorrection) to get the exact readback.
      Read back the full updated details ONCE and wait for explicit caller confirmation before calling again with callerConfirmedDetails: true.
      Updates PostgreSQL, Google Calendar, and sends ONE updated Gmail & WhatsApp confirmation only when finalized.
      Never tell the caller an appointment was updated unless this tool returns success: true.
    `,

    parameters: updateAppointmentParameters,

    execute: async ({
      bookingId,
      verificationHint,
      customerName,
      phone,
      customerEmail,
      spelledEmailLetters,
      address,
      reason,
      callerConfirmedDetails,
    }) => {
      const startedAt = performance.now();
      const resolvedEmail = resolveVerifiedEmail(customerEmail, spelledEmailLetters);
      const effectiveEmail = resolvedEmail.email;
      const spelledEmailForReadback = resolvedEmail.spelledForVoice;

      if (resolvedEmail.spelledMismatch) {
        logger.info('appointment.update.email_spell_gate_corrected', {
          businessId: context.businessId,
          bookingId,
          rawEmail: customerEmail ?? null,
          verifiedEmail: effectiveEmail ?? null,
        });
      }

      const fingerprint = JSON.stringify({
        bookingId: bookingId.trim().toLowerCase(),
        customerName: customerName?.trim() ?? '',
        phone: phone?.trim() ?? '',
        email: effectiveEmail ?? '',
        address: address?.trim() ?? '',
        reason: reason?.trim() ?? '',
      });

      const isLiveVoiceSession = typeof context.userTurnCount === 'number';
      const draftMatchesAndCallerReplied =
        pendingDraft !== null &&
        pendingDraft.fingerprint === fingerprint &&
        (!isLiveVoiceSession || (context.userTurnCount ?? 0) > pendingDraft.userTurnCountAtDraft);

      if (!callerConfirmedDetails || (isLiveVoiceSession && !draftMatchesAndCallerReplied)) {
        if (isLiveVoiceSession) {
          pendingDraft = {
            fingerprint,
            userTurnCountAtDraft: context.userTurnCount ?? 0,
          };
        }
        logger.warn('appointment.update.blocked_unconfirmed', {
          businessId: context.businessId,
          bookingId,
          callerConfirmedDetails,
          userTurnCount: context.userTurnCount ?? null,
          spelledEmailForReadback,
        });

        const summaryParts: string[] = [];
        if (customerName) summaryParts.push(`Name: ${customerName}`);
        if (phone) summaryParts.push(`Phone: ${phone}`);
        if (spelledEmailForReadback) summaryParts.push(`Email spelled as "${spelledEmailForReadback}"`);
        if (address) summaryParts.push(`Address: ${address}`);
        if (reason) summaryParts.push(`Reason: ${reason}`);
        const summaryText =
          summaryParts.length > 0 ? summaryParts.join(', ') : 'the requested changes';

        return {
          success: false,
          error: 'CONFIRMATION_REQUIRED',
          spelledEmailForReadback,
          verifiedEmail: effectiveEmail ?? null,
          message: `NOT UPDATED YET. Warmly read back these updated details ONCE — ${summaryText} — and ask naturally: "Would you like to change anything else, or does everything sound right to save and send your updated confirmation?" STOP and wait for explicit caller confirmation before calling updateAppointment with callerConfirmedDetails: true.`,
        };
      }

      pendingDraft = null;

      logger.info('appointment.update.started', {
        businessId: context.businessId,
        bookingId,
      });

      try {
        const result = await bookingService.updateAppointment(context, {
          bookingId,
          ...(verificationHint !== undefined ? { verificationHint } : {}),
          ...(customerName !== undefined ? { customerName } : {}),
          ...(phone !== undefined ? { phone } : {}),
          ...(effectiveEmail !== undefined ? { customerEmail: effectiveEmail } : {}),
          ...(address !== undefined ? { address } : {}),
          ...(reason !== undefined ? { reason } : {}),
          asyncCalendarSync: true,
        });

        const durationMs = Math.round(performance.now() - startedAt);
        recordToolMetric('updateAppointment', durationMs, result.success);

        if (!result.success) {
          logger.warn('appointment.update.failed', {
            businessId: context.businessId,
            bookingId,
            error: result.error,
          });
          return {
            success: false,
            error: result.error,
            message: result.message,
          };
        }

        logger.info('appointment.update.succeeded', {
          businessId: context.businessId,
          bookingId: result.booking.id,
          calendarUpdated: result.calendarUpdated,
          durationMs,
        });

        return {
          success: true,
          bookingCode:
            result.booking.bookingCode || `BK${result.booking.id.slice(0, 6).toUpperCase()}`,
          bookingId: result.booking.id,
          customerName: result.booking.customerName,
          phone: result.booking.phoneE164,
          customerEmail: result.booking.customerEmail ?? null,
          address: result.booking.address ?? null,
          reason: result.booking.reason,
          calendarUpdated: result.calendarUpdated,
          message: result.message,
        };
      } catch (error) {
        logger.error('appointment.update.error', {
          businessId: context.businessId,
          bookingId,
          error,
        });
        return {
          success: false,
          error: 'UPDATE_ERROR',
          message:
            'The appointment could not be updated right now. Do not tell the caller it was updated.',
        };
      }
    },
  });
}

import { tool } from '@livekit/agents';
import { z } from 'zod';
import {
  isMinorSpellingDrift,
  verifyCallerDetailsGateway,
  type VerifiedCallerDetails,
} from '../lib/spelling-gateway.ts';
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
  spelledNameLetters: z
    .string()
    .optional()
    .describe(
      'Exact letter-by-letter spelling of the caller name if spelled by the caller, separating words with commas (e.g. "J-O-H-N, D-O-E"), with NO autocorrection.',
    ),
  phone: z
    .string()
    .min(7)
    .optional()
    .describe('Corrected caller phone number.'),
  spelledPhoneDigits: z
    .string()
    .optional()
    .describe('Exact spoken digits of the updated phone number if dictated digit-by-digit.'),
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
  spelledAddressLetters: z
    .string()
    .optional()
    .describe('Exact letter-by-letter spelling of any address or location spelled by the caller.'),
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
    bookingId: string;
    reason: string | undefined;
    verified: VerifiedCallerDetails;
    userTurnCountAtDraft: number;
  } | null = null;

  return tool({
    name: 'updateAppointment',

    description: `
      Update details (customerName, phone, customerEmail, address, or reason) of an already-booked appointment
      using its Booking ID (e.g. BK001) or UUID, even in a new/follow-up call (pass verificationHint with caller name or phone).
      UNIFIED SPELLING GATEWAY & BATCHED UPDATES: Collect every field the caller wants to change first, then call once
      with callerConfirmedDetails: false (passing spelledNameLetters, spelledPhoneDigits, spelledEmailLetters, or spelledAddressLetters
      verbatim for ANY detail the caller spelled out, with NO autocorrection).
      Read back the returned verified details ONCE and wait for explicit caller confirmation before calling again with callerConfirmedDetails: true.
      Updates PostgreSQL, Google Calendar, and sends ONE updated Gmail & WhatsApp confirmation only when finalized.
      Never tell the caller an appointment was updated unless this tool returns success: true.
    `,

    parameters: updateAppointmentParameters,

    execute: async ({
      bookingId,
      verificationHint,
      customerName,
      spelledNameLetters,
      phone,
      spelledPhoneDigits,
      customerEmail,
      spelledEmailLetters,
      address,
      spelledAddressLetters,
      reason,
      callerConfirmedDetails,
    }) => {
      const startedAt = performance.now();
      const gateway = verifyCallerDetailsGateway({
        customerName,
        spelledNameLetters,
        phone,
        spelledPhoneDigits,
        customerEmail,
        spelledEmailLetters,
        address,
        spelledAddressLetters,
      });

      if (gateway.corrections.length > 0) {
        logger.info('appointment.update.spelling_gateway_corrected', {
          businessId: context.businessId,
          bookingId,
          corrections: gateway.corrections,
        });
      }

      let finalVerified: VerifiedCallerDetails = gateway.verified;
      const normalizedBookingId = bookingId.trim().toLowerCase();
      const isLiveVoiceSession = typeof context.userTurnCount === 'number';

      // Confirmed Draft Lock: if the caller just confirmed our draft in a new turn and the LLM
      // dropped a spelled* parameter and drifted slightly (<= 2 chars), lock to the exact confirmed draft values.
      let draftMatchesAndCallerReplied = false;
      if (
        pendingDraft !== null &&
        pendingDraft.bookingId === normalizedBookingId &&
        (pendingDraft.reason ?? '') === (reason?.trim() ?? '') &&
        (!isLiveVoiceSession || (context.userTurnCount ?? 0) > pendingDraft.userTurnCountAtDraft)
      ) {
        const draft = pendingDraft.verified;
        const nameOk =
          (draft.customerName ?? '') === (finalVerified.customerName ?? '') ||
          (!spelledNameLetters && isMinorSpellingDrift(draft.customerName, finalVerified.customerName));
        const phoneOk = (draft.phone ?? '') === (finalVerified.phone ?? '');
        const emailOk =
          (draft.customerEmail ?? '') === (finalVerified.customerEmail ?? '') ||
          (!spelledEmailLetters &&
            isMinorSpellingDrift(draft.customerEmail, finalVerified.customerEmail));
        const addressOk =
          (draft.address ?? '') === (finalVerified.address ?? '') ||
          (!spelledAddressLetters && isMinorSpellingDrift(draft.address, finalVerified.address));

        if (nameOk && phoneOk && emailOk && addressOk) {
          draftMatchesAndCallerReplied = true;
          finalVerified = draft;
        }
      }

      const verifiedWithoutPriorDraft =
        callerConfirmedDetails &&
        pendingDraft === null &&
        (!finalVerified.customerEmail || Boolean(spelledEmailLetters));

      if (
        !callerConfirmedDetails ||
        (isLiveVoiceSession && !draftMatchesAndCallerReplied && !verifiedWithoutPriorDraft)
      ) {
        if (isLiveVoiceSession) {
          pendingDraft = {
            bookingId: normalizedBookingId,
            reason: reason?.trim() || undefined,
            verified: finalVerified,
            userTurnCountAtDraft: context.userTurnCount ?? 0,
          };
        }
        logger.warn('appointment.update.blocked_unconfirmed', {
          businessId: context.businessId,
          bookingId,
          callerConfirmedDetails,
          userTurnCount: context.userTurnCount ?? null,
          spelledNameForReadback: gateway.readback.spelledNameForReadback,
          spelledEmailForReadback: gateway.readback.spelledEmailForReadback,
        });

        const summaryParts: string[] = [];
        if (finalVerified.customerName) {
          summaryParts.push(
            gateway.readback.spelledNameForReadback
              ? `Name: ${finalVerified.customerName} (then spell: "${gateway.readback.spelledNameForReadback}")`
              : `Name: ${finalVerified.customerName}`,
          );
        }
        if (finalVerified.phone) {
          summaryParts.push(
            `Phone: ${gateway.readback.spelledPhoneForReadback ?? finalVerified.phone}`,
          );
        }
        if (finalVerified.customerEmail && gateway.readback.spelledEmailForReadback) {
          summaryParts.push(
            `Email: ${finalVerified.customerEmail} (then spell: "${gateway.readback.spelledEmailForReadback}")`,
          );
        }
        if (finalVerified.address) summaryParts.push(`Address: ${finalVerified.address}`);
        if (reason) summaryParts.push(`Reason: ${reason}`);
        const summaryText =
          summaryParts.length > 0 ? summaryParts.join('; ') : 'the requested changes';

        return {
          success: false,
          error: 'CONFIRMATION_REQUIRED',
          verifiedDetails: finalVerified,
          verifiedEmail: finalVerified.customerEmail ?? null,
          spelledNameForReadback: gateway.readback.spelledNameForReadback,
          spelledPhoneForReadback: gateway.readback.spelledPhoneForReadback,
          spelledEmailForReadback: gateway.readback.spelledEmailForReadback,
          message: `NOT UPDATED YET. Respond in the caller's language (English or Urdu). Read back these exact verified details ONCE — for Name and Email say the complete value first then spell it; for Phone pronounce the digits ONCE ONLY (never repeat the phone number twice) — ${summaryText} — and ask if they want to change anything else or confirm to save and send the updated confirmation. STOP and wait for explicit caller confirmation before calling updateAppointment with callerConfirmedDetails: true.`,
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
          ...(finalVerified.customerName !== undefined
            ? { customerName: finalVerified.customerName }
            : {}),
          ...(finalVerified.phone !== undefined ? { phone: finalVerified.phone } : {}),
          ...(finalVerified.customerEmail !== undefined
            ? { customerEmail: finalVerified.customerEmail }
            : {}),
          ...(finalVerified.address !== undefined ? { address: finalVerified.address } : {}),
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

        const updatedCode =
          result.booking.bookingCode || `BK${result.booking.id.slice(0, 6).toUpperCase()}`;

        return {
          success: true,
          bookingCode: updatedCode,
          bookingId: result.booking.id,
          customerName: result.booking.customerName,
          phone: result.booking.phoneE164,
          customerEmail: result.booking.customerEmail ?? null,
          address: result.booking.address ?? null,
          reason: result.booking.reason,
          calendarUpdated: result.calendarUpdated,
          message: `${result.message} Immediately confirm to the caller in their language that booking ${updatedCode} has been updated and the updated confirmation has been sent, then ask if there is anything else you can help with.`,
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

import { tool } from '@livekit/agents';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { getAppConfig } from '../config/index.ts';
import { NORTHSTAR_BUSINESS_ID } from '../db/seed.ts';
import { resolveVerifiedEmail } from '../lib/email-spelling.ts';
import { logger } from '../lib/logger.ts';
import type { BusinessContext } from '../models/business.ts';
import {
  InMemoryAppointmentRepository,
  PostgresAppointmentRepository,
} from '../repositories/appointment-repository.ts';
import { BookingService } from '../services/booking-service.ts';
import { createDefaultBusinessService } from '../services/business-service.ts';
import { GoogleCalendarAdapter } from '../services/google-calendar-adapter.ts';
import { recordToolMetric } from '../services/metrics-service.ts';

export const bookAppointmentParameters = z.object({
  slotId: z
    .string()
    .min(1)
    .describe('The exact opaque slotId returned by the most recent availability tool result.'),
  customerName: z.string().min(1).describe('The caller name exactly as confirmed by the caller.'),
  phone: z
    .string()
    .min(7)
    .describe('The caller phone number exactly as confirmed by the caller.'),
  customerEmail: z
    .string()
    .optional()
    .describe('Optional caller email address to send the booking confirmation email.'),
  spelledEmailLetters: z
    .string()
    .optional()
    .describe(
      'Exact letter-by-letter spelling of the caller email handle or full email as spoken by the caller (e.g. "j o h n dot d o e at gmail dot com"), with NO autocorrection.',
    ),
  address: z
    .string()
    .optional()
    .describe('The service street address or city confirmed by the caller.'),
  reason: z
    .string()
    .min(1)
    .describe('A short description of why the caller needs the appointment.'),
  callerConfirmedDetails: z
    .boolean()
    .describe(
      'Set false FIRST as soon as you collect all details (before reading back) to get the verified spelledEmailForReadback. Set true ONLY AFTER reading back those details ONCE and receiving explicit caller confirmation.',
    ),
});

export function createBookAppointmentTool(context: BusinessContext, bookingService: BookingService) {
  let pendingDraft: {
    slotId: string;
    normalizedEmail: string;
    userTurnCountAtDraft: number;
  } | null = null;

  return tool({
    name: 'bookAppointment',

    description: `
      Book one verified appointment using the exact slotId from the latest getAvailableAppointments result.
      SINGLE-CONFIRMATION FLOW:
      1) As soon as you have name, phone, and email (if provided), IMMEDIATELY call bookAppointment with callerConfirmedDetails: false (and pass spelledEmailLetters verbatim as spelled by the caller, with NO autocorrection) BEFORE reading back details.
      2) When CONFIRMATION_REQUIRED returns, warmly read back the summary and spelledEmailForReadback ONCE and ask: "Does everything sound right?"
      3) After the caller explicitly says yes, call bookAppointment with callerConfirmedDetails: true to finalize.
      Never ask for confirmation twice, and never claim the appointment is booked unless this tool returns success: true.
    `,

    parameters: bookAppointmentParameters,

    execute: async ({
      slotId,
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
      const normalizedEmail = effectiveEmail ?? '';
      const spelledEmailForReadback = resolvedEmail.spelledForVoice;

      if (resolvedEmail.spelledMismatch) {
        logger.info('appointment.booking.email_spell_gate_corrected', {
          businessId: context.businessId,
          slotId,
          rawEmail: customerEmail ?? null,
          verifiedEmail: effectiveEmail ?? null,
        });
      }

      // Phase-1 / Turn-Verified Confirmation Guard:
      // In live voice sessions (context.userTurnCount !== undefined), it is code-enforced that:
      // 1) A draft readback MUST happen first, returning the exact spelledEmailForReadback of the verified string.
      // 2) The caller MUST speak a subsequent confirmation turn (userTurnCount > userTurnCountAtDraft)
      //    for this exact slotId + normalizedEmail before any DB write, Email, or WhatsApp is allowed!
      const isLiveVoiceSession = typeof context.userTurnCount === 'number';
      const draftMatchesAndCallerReplied =
        pendingDraft !== null &&
        pendingDraft.slotId === slotId &&
        pendingDraft.normalizedEmail === normalizedEmail &&
        (!isLiveVoiceSession || (context.userTurnCount ?? 0) > pendingDraft.userTurnCountAtDraft);

      if (!callerConfirmedDetails || (isLiveVoiceSession && !draftMatchesAndCallerReplied)) {
        if (isLiveVoiceSession) {
          pendingDraft = {
            slotId,
            normalizedEmail,
            userTurnCountAtDraft: context.userTurnCount ?? 0,
          };
        }
        logger.warn('appointment.booking.blocked_unconfirmed', {
          businessId: context.businessId,
          slotId,
          callerConfirmedDetails,
          userTurnCount: context.userTurnCount ?? null,
          spelledEmailForReadback,
        });
        return {
          success: false,
          error: 'CONFIRMATION_REQUIRED',
          spelledEmailForReadback,
          verifiedEmail: effectiveEmail ?? null,
          message: spelledEmailForReadback
            ? `NOT BOOKED YET. Warmly read back these details ONCE right now — Patient: ${customerName}, Phone: ${phone}, Service: ${reason}, and email spelled as "${spelledEmailForReadback}" — then ask naturally: "Does everything sound right?" STOP and wait for explicit caller confirmation before calling bookAppointment with callerConfirmedDetails: true.`
            : `NOT BOOKED YET. Warmly read back these details ONCE right now — Patient: ${customerName}, Phone: ${phone}, Service: ${reason} — then ask naturally: "Does everything sound right?" STOP and wait for explicit caller confirmation before calling bookAppointment with callerConfirmedDetails: true.`,
        };
      }

      // Clear draft once caller has explicitly confirmed in a new turn
      pendingDraft = null;

      logger.info('appointment.booking.started', {
        businessId: context.businessId,
        slotId,
      });

      const idempotencyKey = `${context.callId ?? 'session'}:${slotId}`;

      try {
        const result = await bookingService.bookAppointment(context, {
          slotId,
          customerName,
          phone,
          ...(effectiveEmail ? { customerEmail: effectiveEmail } : {}),
          ...(address ? { address } : {}),
          reason,
          idempotencyKey,
          asyncCalendarSync: true,
        });

        if (!result.success) {
          logger.warn('appointment.booking.failed', {
            businessId: context.businessId,
            slotId,
            error: result.error,
          });

          return {
            success: false,
            error: result.error,
            message: result.message,
          };
        }

        const durationMs = Math.round(performance.now() - startedAt);
        recordToolMetric('bookAppointment', durationMs, true);

        logger.info('appointment.booking.succeeded', {
          businessId: context.businessId,
          bookingId: result.booking.id,
          slotId,
          idempotentReplay: result.idempotentReplay,
          durationMs,
        });

        const tz = result.booking.timezone || 'Asia/Karachi';
        const startLocal = DateTime.fromISO(result.booking.startsAt, { zone: 'utc' }).setZone(tz);
        const endLocal = DateTime.fromISO(result.booking.endsAt, { zone: 'utc' }).setZone(tz);

        const bookingCode =
          result.booking.bookingCode || `BK${result.booking.id.slice(0, 6).toUpperCase()}`;

        return {
          success: true,
          pendingConfirmation: Boolean(result.pendingConfirmation),
          bookingCode,
          bookingId: result.booking.id,
          slotId,
          date: startLocal.isValid ? startLocal.toFormat('cccc, LLL d, yyyy') : result.booking.label,
          startTime: startLocal.isValid ? startLocal.toFormat('h:mm a') : result.booking.startsAt,
          endTime: endLocal.isValid ? endLocal.toFormat('h:mm a') : result.booking.endsAt,
          timeZone: tz,
          address: result.booking.address ?? null,
          appointmentLabel: result.booking.label,
          start: result.booking.startsAt,
          end: result.booking.endsAt,
          message: `${result.message} Share Booking ID ${bookingCode} with the caller (never read the raw UUID).`,
        };
      } catch (error) {
        logger.error('appointment.booking.error', {
          businessId: context.businessId,
          slotId,
          error,
        });

        return {
          success: false,
          error: 'BOOKING_ERROR',
          message:
            'The appointment could not be finalized. Do not tell the caller that it was booked.',
        };
      }
    },
  });
}

function createDefaultBookingService(): BookingService {
  const config = getAppConfig();
  const appointmentRepository = config.database.isPostgresConfigured
    ? new PostgresAppointmentRepository()
    : new InMemoryAppointmentRepository();
  return new BookingService({
    businessService: createDefaultBusinessService(),
    appointmentRepository,
    calendarAdapter: new GoogleCalendarAdapter(),
  });
}

export const bookAppointment = createBookAppointmentTool(
  { businessId: NORTHSTAR_BUSINESS_ID },
  createDefaultBookingService(),
);

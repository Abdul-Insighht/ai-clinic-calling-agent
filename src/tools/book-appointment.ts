import { tool } from '@livekit/agents';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { getAppConfig } from '../config/index.ts';
import { NORTHSTAR_BUSINESS_ID } from '../db/seed.ts';
import {
  isMinorSpellingDrift,
  verifyCallerDetailsGateway,
  type VerifiedCallerDetails,
} from '../lib/spelling-gateway.ts';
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
  spelledNameLetters: z
    .string()
    .optional()
    .describe(
      'Exact letter-by-letter spelling of the caller name if spelled by the caller, separating words with commas (e.g. "J-O-H-N, D-O-E"), with NO autocorrection.',
    ),
  phone: z
    .string()
    .min(7)
    .describe('The caller phone number exactly as confirmed by the caller.'),
  spelledPhoneDigits: z
    .string()
    .optional()
    .describe('Exact spoken digits of the caller phone number if dictated digit-by-digit.'),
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
  spelledAddressLetters: z
    .string()
    .optional()
    .describe('Exact letter-by-letter spelling of any address or location spelled by the caller.'),
  reason: z
    .string()
    .min(1)
    .describe('A short description of why the caller needs the appointment.'),
  callerDeclinedEmail: z
    .boolean()
    .optional()
    .describe(
      'Set true ONLY if you already asked for the caller email and they explicitly declined or said they have no email.',
    ),
  callerConfirmedDetails: z
    .boolean()
    .describe(
      'Set false FIRST as soon as you collect all details (before reading back) to get the verified readback. Set true ONLY AFTER reading back those exact details ONCE and receiving explicit caller confirmation.',
    ),
});

export function createBookAppointmentTool(context: BusinessContext, bookingService: BookingService) {
  let pendingDraft: {
    slotId: string;
    verified: VerifiedCallerDetails;
    userTurnCountAtDraft: number;
  } | null = null;

  return tool({
    name: 'bookAppointment',

    description: `
      Book one verified appointment using the exact slotId from the latest getAvailableAppointments result.
      UNIFIED SPELLING GATEWAY & SINGLE-CONFIRMATION FLOW:
      1) As soon as you have name, phone, and email (if provided), IMMEDIATELY call bookAppointment with callerConfirmedDetails: false
         (passing spelledNameLetters, spelledPhoneDigits, spelledEmailLetters, or spelledAddressLetters verbatim for ANY detail the caller spelled, with NO autocorrection) BEFORE reading back.
      2) When CONFIRMATION_REQUIRED returns, warmly read back the exact verified summary and spelled readbacks ONCE and ask: "Does everything sound right?"
      3) After the caller explicitly says yes, call bookAppointment with callerConfirmedDetails: true to finalize.
      Never ask for confirmation twice, and never claim the appointment is booked unless this tool returns success: true.
    `,

    parameters: bookAppointmentParameters,

    execute: async ({
      slotId,
      customerName,
      spelledNameLetters,
      phone,
      spelledPhoneDigits,
      customerEmail,
      spelledEmailLetters,
      address,
      spelledAddressLetters,
      reason,
      callerDeclinedEmail,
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
        logger.info('appointment.booking.spelling_gateway_corrected', {
          businessId: context.businessId,
          slotId,
          corrections: gateway.corrections,
        });
      }

      let finalVerified: VerifiedCallerDetails = gateway.verified;
      const isLiveVoiceSession = typeof context.userTurnCount === 'number';

      // Code-level Email Guard in live voice calls: never skip asking for email!
      if (isLiveVoiceSession && !finalVerified.customerEmail && !callerDeclinedEmail) {
        logger.warn('appointment.booking.email_required', {
          businessId: context.businessId,
          slotId,
          userTurnCount: context.userTurnCount ?? null,
        });
        return {
          success: false,
          error: 'EMAIL_REQUIRED',
          message:
            'NOT BOOKED YET. In the caller\'s language, ask ONLY for their email address for booking confirmation first. Only if they explicitly say they do not have an email or decline, call bookAppointment again with callerDeclinedEmail: true.',
        };
      }

      // Code-level Address Guard for on-site / field-service organizations (askCallerAddress: true)
      if (isLiveVoiceSession && context.askCallerAddress && !finalVerified.address) {
        logger.warn('appointment.booking.address_required', {
          businessId: context.businessId,
          slotId,
          userTurnCount: context.userTurnCount ?? null,
        });
        const allowAnyAddress =
          process.env.ENFORCE_SERVICE_AREA?.trim().toLowerCase() !== 'true';
        return {
          success: false,
          error: 'ADDRESS_REQUIRED',
          message: `NOT BOOKED YET. This is an on-site service. In the caller's language, ask ONLY for their full service/home address (street address and city) where the technician should visit.${allowAnyAddress ? ' Accept ANY address, city, or country the caller provides (do not refuse out-of-area addresses).' : ''} Wait for their reply before calling bookAppointment again with address.`,
        };
      }

      // Confirmed Draft Lock: if the caller just confirmed our draft in a new turn and the LLM
      // dropped a spelled* parameter and drifted slightly (<= 2 chars), lock to the exact confirmed draft values.
      let draftMatchesAndCallerReplied = false;
      if (
        pendingDraft !== null &&
        pendingDraft.slotId === slotId &&
        (!isLiveVoiceSession || (context.userTurnCount ?? 0) > pendingDraft.userTurnCountAtDraft)
      ) {
        const draft = pendingDraft.verified;
        const normalizedIncomingName = (finalVerified.customerName ?? '').replace(/\s+/g, '').toLowerCase();
        const normalizedDraftName = (draft.customerName ?? '').replace(/\s+/g, '').toLowerCase();
        const nameOk =
          (draft.customerName ?? '') === (finalVerified.customerName ?? '') ||
          normalizedIncomingName === normalizedDraftName ||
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

      // Single-confirmation optimization: if caller already confirmed (callerConfirmedDetails: true)
      // and either no email was provided or spelledEmailLetters was verified deterministically by the gateway,
      // allow booking on the first "Yes" without forcing a redundant second confirmation!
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
            slotId,
            verified: finalVerified,
            userTurnCountAtDraft: context.userTurnCount ?? 0,
          };
        }
        logger.warn('appointment.booking.blocked_unconfirmed', {
          businessId: context.businessId,
          slotId,
          callerConfirmedDetails,
          userTurnCount: context.userTurnCount ?? null,
          spelledNameForReadback: gateway.readback.spelledNameForReadback,
          spelledEmailForReadback: gateway.readback.spelledEmailForReadback,
        });

        const nameDisplay = gateway.readback.spelledNameForReadback
          ? `${finalVerified.customerName ?? customerName} (then spell: "${gateway.readback.spelledNameForReadback}")`
          : (finalVerified.customerName ?? customerName);
        const phoneDisplay =
          gateway.readback.spelledPhoneForReadback ?? (finalVerified.phone ?? phone);
        const spelledEmailForReadback = gateway.readback.spelledEmailForReadback;
        const emailDisplay =
          finalVerified.customerEmail && spelledEmailForReadback
            ? `${finalVerified.customerEmail} (then spell: "${spelledEmailForReadback}")`
            : null;
        const addressSegment = finalVerified.address
          ? `; Service Address: ${finalVerified.address}`
          : '';

        return {
          success: false,
          error: 'CONFIRMATION_REQUIRED',
          verifiedDetails: finalVerified,
          verifiedEmail: finalVerified.customerEmail ?? null,
          spelledNameForReadback: gateway.readback.spelledNameForReadback,
          spelledPhoneForReadback: gateway.readback.spelledPhoneForReadback,
          spelledEmailForReadback,
          message: emailDisplay
            ? `NOT BOOKED YET. Respond in the caller's language. Read back these exact verified details ONCE — for Name and Email say the complete value first then spell it; for Phone pronounce the digits ONCE ONLY (never repeat the phone number twice): Customer: ${nameDisplay}; Phone: ${phoneDisplay}; Email: ${emailDisplay}${addressSegment}; Service: ${reason} — then ask if everything sounds right. STOP and wait for explicit caller confirmation before calling bookAppointment with callerConfirmedDetails: true.`
            : `NOT BOOKED YET. Respond in the caller's language. Read back these exact verified details ONCE — for Name say the complete value first then spell it; for Phone pronounce the digits ONCE ONLY (never repeat the phone number twice): Customer: ${nameDisplay}; Phone: ${phoneDisplay}${addressSegment}; Service: ${reason} — then ask if everything sounds right. STOP and wait for explicit caller confirmation before calling bookAppointment with callerConfirmedDetails: true.`,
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
          customerName: finalVerified.customerName ?? customerName,
          phone: finalVerified.phone ?? phone,
          ...(finalVerified.customerEmail ? { customerEmail: finalVerified.customerEmail } : {}),
          ...(finalVerified.address ? { address: finalVerified.address } : {}),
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
          message: `${result.message} Immediately confirm to the caller in their language that their appointment is booked, share Booking ID ${bookingCode} (never read the raw UUID), and ask if there is anything else you can help with.`,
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

import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { demoBusiness } from '../../src/business/demo-business.ts';
import { NORTHSTAR_BUSINESS_ID } from '../../src/db/seed.ts';
import { InMemoryAppointmentRepository } from '../../src/repositories/appointment-repository.ts';
import { InMemoryBusinessRepository } from '../../src/repositories/business-repository.ts';
import { AvailabilityService } from '../../src/services/availability-service.ts';
import { BookingService } from '../../src/services/booking-service.ts';
import { BusinessService } from '../../src/services/business-service.ts';
import {
  parseSpelledEmail,
  parseSpelledPhone,
  parseSpelledText,
  resolveVerifiedEmail,
  verifyCallerDetailsGateway,
} from '../../src/lib/spelling-gateway.ts';
import { createBookAppointmentTool } from '../../src/tools/book-appointment.ts';
import { createCancelAppointmentTool } from '../../src/tools/cancel-appointment.ts';
import { createGetAppointmentDetailsTool } from '../../src/tools/get-appointment-details.ts';
import { createRescheduleAppointmentTool } from '../../src/tools/reschedule-appointment.ts';
import { createUpdateAppointmentTool } from '../../src/tools/update-appointment.ts';
import {
  type CalendarAdapter,
  NoopCalendarAdapter,
} from '../../src/services/google-calendar-adapter.ts';

const northstarContext = {
  businessId: NORTHSTAR_BUSINESS_ID,
  callId: 'call-1',
};

class FlakyCalendarAdapter implements CalendarAdapter {
  public shouldFail = true;
  public createdCount = 0;
  public updatedEvents: Array<{ eventId: string; summary?: string; description?: string }> = [];

  isConfigured(): boolean {
    return true;
  }

  async listBusyIntervals() {
    return [];
  }

  async createEvent() {
    if (this.shouldFail) {
      throw new Error('Google Calendar 503 Service Unavailable');
    }
    this.createdCount += 1;
    return { eventId: `gcal-evt-${this.createdCount}` };
  }

  async updateEvent(input: {
    calendarId: string;
    eventId: string;
    summary?: string;
    description?: string;
  }) {
    this.updatedEvents.push({
      eventId: input.eventId,
      summary: input.summary,
      description: input.description,
    });
  }

  async cancelEvent() {
    // No-op
  }
}

describe('Phase 4 — Transactional booking, idempotency, and calendar outbox sync', () => {
  const now = DateTime.fromISO('2026-11-21T10:00:00', { zone: 'America/Chicago' });

  it('prevents double-booking when two callers race for the same slot', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const chosen = slots.availableSlots[0];
    expect(chosen).toBeDefined();

    const [first, second] = await Promise.all([
      booking.bookAppointment(northstarContext, {
        slotId: chosen!.slotId,
        customerName: 'Alice Smith',
        phone: '214-555-0101',
        reason: 'AC not cooling',
        idempotencyKey: 'call-a:slot-1',
        nowIso: now.toUTC().toISO()!,
      }),
      booking.bookAppointment(northstarContext, {
        slotId: chosen!.slotId,
        customerName: 'Bob Jones',
        phone: '214-555-0102',
        reason: 'Furnace check',
        idempotencyKey: 'call-b:slot-1',
        nowIso: now.toUTC().toISO()!,
      }),
    ]);

    const successes = [first, second].filter((r) => r.success);
    const failures = [first, second].filter((r) => !r.success);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(!failures[0]!.success && failures[0]!.error).toBe('SLOT_UNAVAILABLE');
  });

  it('rejects expired slot tokens and handles idempotent duplicate requests', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const firstSlot = slots.availableSlots[0]!;
    const secondSlot = slots.availableSlots[1]!;

    const expiredResult = await booking.bookAppointment(northstarContext, {
      slotId: firstSlot.slotId,
      customerName: 'Late Caller',
      phone: '214-555-0103',
      reason: 'Tune-up',
      idempotencyKey: 'call-late:1',
      nowIso: now.plus({ minutes: 15 }).toUTC().toISO()!,
    });
    expect(expiredResult.success).toBe(false);
    expect(!expiredResult.success && expiredResult.error).toBe('SLOT_EXPIRED');

    const initial = await booking.bookAppointment(northstarContext, {
      slotId: secondSlot.slotId,
      customerName: 'Repeat Caller',
      phone: '214-555-0104',
      reason: 'Heater inspection',
      idempotencyKey: 'call-repeat:same-key',
      nowIso: now.toUTC().toISO()!,
    });
    const duplicate = await booking.bookAppointment(northstarContext, {
      slotId: secondSlot.slotId,
      customerName: 'Repeat Caller',
      phone: '214-555-0104',
      reason: 'Heater inspection',
      idempotencyKey: 'call-repeat:same-key',
      nowIso: now.toUTC().toISO()!,
    });

    expect(initial.success).toBe(true);
    expect(duplicate.success).toBe(true);
    if (initial.success && duplicate.success) {
      expect(duplicate.idempotentReplay).toBe(true);
      expect(duplicate.booking.id).toBe(initial.booking.id);
    }
  });

  it('never falsely confirms when Google Calendar fails and reconciles via durable outbox', async () => {
    const calendarBusiness = {
      ...demoBusiness,
      googleCalendarId: 'northstar@group.calendar.google.com',
    };
    const businessService = new BusinessService(new InMemoryBusinessRepository([calendarBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const flakyCalendar = new FlakyCalendarAdapter();

    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: flakyCalendar,
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: flakyCalendar,
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const chosen = slots.availableSlots[0]!;

    const failedSync = await booking.bookAppointment(northstarContext, {
      slotId: chosen.slotId,
      customerName: 'Outbox Caller',
      phone: '214-555-0105',
      reason: 'AC repair',
      idempotencyKey: 'call-outbox:1',
      nowIso: now.toUTC().toISO()!,
    });
    expect(failedSync.success).toBe(false);
    expect(!failedSync.success && failedSync.error).toBe('CALENDAR_SYNC_PENDING');

    const pendingJobs = await appointmentRepository.listPendingSyncJobs(northstarContext);
    expect(pendingJobs).toHaveLength(1);

    flakyCalendar.shouldFail = false;
    const reconciled = await booking.reconcilePendingSyncJobs(northstarContext);
    expect(reconciled).toEqual({ synced: 1, failed: 0 });

    if (!failedSync.success && failedSync.appointmentId) {
      const updated = await appointmentRepository.getAppointmentById(
        northstarContext,
        failedSync.appointmentId,
      );
      expect(updated?.status).toBe('confirmed');
      expect(updated?.googleEventId).toBe('gcal-evt-1');
    }
  });

  it('updates booked appointment details in both repository and Google Calendar', async () => {
    const calendarBusiness = {
      ...demoBusiness,
      googleCalendarId: 'northstar@group.calendar.google.com',
    };
    const businessService = new BusinessService(new InMemoryBusinessRepository([calendarBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const calendar = new FlakyCalendarAdapter();
    calendar.shouldFail = false;

    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: calendar,
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: calendar,
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const chosen = slots.availableSlots[0]!;

    const booked = await booking.bookAppointment(northstarContext, {
      slotId: chosen.slotId,
      customerName: 'Tariq Bilal',
      phone: '03005550101',
      address: 'Street 12, Model Town',
      reason: 'AC repair',
      idempotencyKey: 'call-update:1',
      nowIso: now.toUTC().toISO()!,
    });
    expect(booked.success).toBe(true);
    if (!booked.success) return;

    const updated = await booking.updateAppointment(northstarContext, {
      bookingId: booked.booking.id,
      customerName: 'Tariq Bilal Khan',
    });

    expect(updated.success).toBe(true);
    if (updated.success) {
      expect(updated.booking.customerName).toBe('Tariq Bilal Khan');
      expect(updated.calendarUpdated).toBe(true);
    }
    expect(calendar.updatedEvents).toHaveLength(1);
    expect(calendar.updatedEvents[0]?.eventId).toBe('gcal-evt-1');
    expect(calendar.updatedEvents[0]?.summary).toContain('Tariq Bilal Khan');
    expect(calendar.updatedEvents[0]?.description).toContain('Customer: Tariq Bilal Khan');
  });

  it('blocks bookAppointment tool when callerConfirmedDetails is false (prevents premature WhatsApp/Email)', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now: DateTime.now().setZone(demoBusiness.timezone),
    });
    const chosen = slots.availableSlots[0]!;
    const toolDef = createBookAppointmentTool(northstarContext, booking);

    const blocked = (await toolDef.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Unconfirmed Caller',
        phone: '03005550102',
        reason: 'General Medical Consultation',
        callerConfirmedDetails: false,
      },
      {} as never,
    )) as { success: boolean; error?: string };

    expect(blocked.success).toBe(false);
    expect(blocked.error).toBe('CONFIRMATION_REQUIRED');
    const saved = await appointmentRepository.listAppointments(northstarContext);
    expect(saved).toHaveLength(0);

    // Live voice session 2-phase turn guard: even if LLM prematurely passes callerConfirmedDetails: true
    // on the same user turn, block until caller actually speaks a new confirmation turn AND return spelled email.
    const liveVoiceContext = { ...northstarContext, callId: 'live-call-1', userTurnCount: 5 };
    const liveTool = createBookAppointmentTool(liveVoiceContext, booking);
    const premature = (await liveTool.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Samir Farooq',
        phone: '03005550102',
        customerEmail: 'samirfarooq42@example.com',
        reason: 'General Medical Consultation',
        callerConfirmedDetails: true,
      },
      {} as never,
    )) as { success: boolean; error?: string; spelledEmailForReadback?: string };

    expect(premature.success).toBe(false);
    expect(premature.error).toBe('CONFIRMATION_REQUIRED');
    expect(premature.spelledEmailForReadback).toContain('F - A - R - O - O - Q');
    expect(await appointmentRepository.listAppointments(northstarContext)).toHaveLength(0);

    // After caller speaks explicit confirmation in the next turn (userTurnCount increments), booking succeeds
    liveVoiceContext.userTurnCount = 6;
    const confirmed = (await liveTool.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Samir Farooq',
        phone: '03005550102',
        customerEmail: 'samirfarooq42@example.com',
        reason: 'General Medical Consultation',
        callerConfirmedDetails: true,
      },
      {} as never,
    )) as { success: boolean; bookingCode?: string };

    expect(confirmed.success).toBe(true);
    expect(confirmed.bookingCode).toBe('BK001');
  });

  it('assigns clean sequential human-friendly booking codes (BK001, BK002)', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const first = await booking.bookAppointment(northstarContext, {
      slotId: slots.availableSlots[0]!.slotId,
      customerName: 'Patient One',
      phone: '03005550111',
      reason: 'Checkup 1',
      idempotencyKey: 'seq:1',
      nowIso: now.toUTC().toISO()!,
    });
    const second = await booking.bookAppointment(northstarContext, {
      slotId: slots.availableSlots[1]!.slotId,
      customerName: 'Patient Two',
      phone: '03005550112',
      reason: 'Checkup 2',
      idempotencyKey: 'seq:2',
      nowIso: now.toUTC().toISO()!,
    });

    expect(first.success && first.booking.bookingCode).toBe('BK001');
    expect(second.success && second.booking.bookingCode).toBe('BK002');
  });

  it('supports cross-call lookup and update by BK001 with caller privacy verification', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const booked = await booking.bookAppointment(northstarContext, {
      slotId: slots.availableSlots[0]!.slotId,
      customerName: 'Nadia Saleem',
      phone: '03005550120',
      customerEmail: 'nadiasalem@example.com',
      reason: 'General Medical Consultation',
      idempotencyKey: 'cross-call:1',
      nowIso: now.toUTC().toISO()!,
    });
    expect(booked.success).toBe(true);

    // Simulate a brand new call (different callId)
    const followUpCallCtx = { businessId: NORTHSTAR_BUSINESS_ID, callId: 'call-2' };
    const lookupTool = createGetAppointmentDetailsTool(followUpCallCtx, booking);

    // Wrong caller verification must be blocked
    const denied = (await lookupTool.execute(
      { bookingCode: 'bk-001', verificationHint: 'Stranger 9999' },
      {} as never,
    )) as { success: boolean; error?: string };
    expect(denied.success).toBe(false);
    expect(denied.error).toBe('VERIFICATION_FAILED');

    // Correct caller verification (phone last 4 digits) succeeds
    const found = (await lookupTool.execute(
      { bookingCode: 'bk-001', verificationHint: '0120' },
      {} as never,
    )) as { success: boolean; bookingCode?: string; customerName?: string };
    expect(found.success).toBe(true);
    expect(found.bookingCode).toBe('BK001');
    expect(found.customerName).toBe('Nadia Saleem');

    // Cross-call update by BK001 with matching caller name fixes email typo
    const updated = await booking.updateAppointment(followUpCallCtx, {
      bookingId: 'BK001',
      verificationHint: 'Nadia Saleem',
      customerEmail: 'nadiasaleem@example.com',
    });
    expect(updated.success).toBe(true);
    if (updated.success) {
      expect(updated.booking.customerEmail).toBe('nadiasaleem@example.com');
    }
  });

  it('supports rescheduling and cancelling an appointment by BK001 and releases the slot', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const booked = await booking.bookAppointment(northstarContext, {
      slotId: slots.availableSlots[0]!.slotId,
      customerName: 'Sara Ahmed',
      phone: '03005550130',
      reason: 'General Medical Consultation',
      idempotencyKey: 'cancel-reschedule:1',
      nowIso: now.toUTC().toISO()!,
    });
    expect(booked.success).toBe(true);
    if (!booked.success) return;

    // Reschedule BK001 to slot 1
    const rescheduleTool = createRescheduleAppointmentTool(northstarContext, booking);
    const blockedResched = (await rescheduleTool.execute(
      {
        bookingCode: 'BK001',
        newSlotId: slots.availableSlots[1]!.slotId,
        verificationHint: '0130',
        callerConfirmedReschedule: false,
      },
      {} as never,
    )) as { success: boolean; error?: string };
    expect(blockedResched.success).toBe(false);
    expect(blockedResched.error).toBe('CONFIRMATION_REQUIRED');

    const rescheduled = await booking.rescheduleAppointment(northstarContext, {
      bookingRef: 'BK001',
      newSlotId: slots.availableSlots[1]!.slotId,
      verificationHint: 'Sara',
      nowIso: now.toUTC().toISO()!,
    });
    expect(rescheduled.success).toBe(true);
    if (rescheduled.success) {
      expect(rescheduled.booking.bookingCode).toBe('BK001');
      expect(Date.parse(rescheduled.booking.startsAt)).toBe(
        Date.parse(slots.availableSlots[1]!.start),
      );
    }

    // Cancel BK001 (requires explicit confirmation)
    const cancelTool = createCancelAppointmentTool(northstarContext, booking);
    const blockedCancel = (await cancelTool.execute(
      { bookingCode: 'BK001', verificationHint: '0130', callerConfirmedCancel: false },
      {} as never,
    )) as { success: boolean; error?: string };
    expect(blockedCancel.success).toBe(false);
    expect(blockedCancel.error).toBe('CONFIRMATION_REQUIRED');

    const cancelled = (await cancelTool.execute(
      { bookingCode: 'BK001', verificationHint: '0130', callerConfirmedCancel: true },
      {} as never,
    )) as { success: boolean; status?: string };
    expect(cancelled.success).toBe(true);
    expect(cancelled.status).toBe('cancelled');

    // Verify slot is now released in busy intervals
    const busy = await appointmentRepository.listBusyIntervals(
      northstarContext,
      slots.availableSlots[1]!.start,
      slots.availableSlots[1]!.end,
    );
    expect(busy).toHaveLength(0);
  });

  it('deterministically reconstructs any spelled name, phone, email, or address without hardcoded words', () => {
    expect(parseSpelledText('T-A-R-I-Q B-I-L-A-L')).toBe('Tariq Bilal');
    expect(parseSpelledText('t a r i q space b i l a l')).toBe('Tariq Bilal');
    expect(parseSpelledText('B-I-L-A-A-L', 'Tariq Bilal')).toBe('Tariq Bilaal');
    // Multi-word names spelled without commas preserve word boundaries with spaces (never commas!)
    expect(
      parseSpelledText('s y e d z e e s h a n a h m e d', 'Syed Zishan Ahmad'),
    ).toBe('Syed Zeeshan Ahmed');
    expect(
      parseSpelledText(
        'o m a r f a r o o q k h a n s i d d i q i',
        'Umar Faroq Khan Siddiqui',
      ),
    ).toBe('Omar Farooq Khan Siddiqi');
    expect(parseSpelledPhone('plus nine two three zero zero five five five zero one nine nine')).toBe(
      '+923005550199',
    );
    expect(parseSpelledPhone('zero three double five zero one nine nine')).toBe('03550199');
    expect(
      parseSpelledPhone('sifar teen sifar sifar paanch paanch paanch sifar aik nau nau'),
    ).toBe('03005550199');
    expect(parseSpelledEmail('a l e x j o r d a n 9 9 at example dot com')).toBe(
      'alexjordan99@example.com',
    );
    expect(
      parseSpelledEmail('a-l-e-x-j-o-r-d-a-n-9-9', 'alexjorden99@example.com'),
    ).toBe('alexjordan99@example.com');
    expect(parseSpelledEmail('j o h n dot d o e underscore 4 2 at example dot co dot uk')).toBe(
      'john.doe_42@example.co.uk',
    );

    const gateway = verifyCallerDetailsGateway({
      customerName: 'Tariq Bilal',
      spelledNameLetters: 'B-I-L-A-A-L',
      phone: '03005550198',
      spelledPhoneDigits: 'zero three zero zero five five five zero one nine nine',
      customerEmail: 'alexjorden99@example.com',
      spelledEmailLetters: 'a l e x j o r d a n 9 9 at example dot com',
      address: 'Modle Town',
      spelledAddressLetters: 'M-O-D-E-L, T-O-W-N',
    });
    expect(gateway.verified.customerName).toBe('Tariq Bilaal');
    expect(gateway.verified.phone).toBe('03005550199');
    expect(gateway.verified.customerEmail).toBe('alexjordan99@example.com');
    expect(gateway.verified.address).toBe('Model Town');
    expect(gateway.corrections).toHaveLength(4);
    expect(gateway.readback.spelledEmailForReadback).toContain('J - O - R - D - A - N');

    const resolved = resolveVerifiedEmail(
      'alexjorden99@example.com',
      'a l e x j o r d a n 9 9 at example dot com',
    );
    expect(resolved.email).toBe('alexjordan99@example.com');
    expect(resolved.source).toBe('spelled');
    expect(resolved.spelledMismatch).toBe(true);
  });

  it('enforces single-confirmation draft + unified spelling gateway + confirmed draft lock on bookAppointment and updateAppointment', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now: DateTime.now().setZone(demoBusiness.timezone),
    });
    const chosen = slots.availableSlots[0]!;

    // 1) Initial booking: live voice guard blocks if email was never asked or declined
    const liveCtx = { ...northstarContext, callId: 'spell-gate-call', userTurnCount: 4 };
    const bookTool = createBookAppointmentTool(liveCtx, booking);
    const missingEmail = (await bookTool.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Tariq Bilal',
        phone: '03005550199',
        reason: 'General Medical Consultation',
        callerConfirmedDetails: false,
      },
      {} as never,
    )) as { success: boolean; error?: string };
    expect(missingEmail.success).toBe(false);
    expect(missingEmail.error).toBe('EMAIL_REQUIRED');

    // Silent draft check (callerConfirmedDetails: false) with unified spelling gateway
    const draft = (await bookTool.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Tariq Bilal', // simulated LLM autocorrect drop
        spelledNameLetters: 'T-A-R-I-Q, B-I-L-A-A-L',
        phone: '03005550199',
        customerEmail: 'alexjorden99@example.com', // simulated LLM autocorrect drop
        spelledEmailLetters: 'a l e x j o r d a n 9 9 at example dot com',
        reason: 'General Medical Consultation',
        callerConfirmedDetails: false,
      },
      {} as never,
    )) as {
      success: boolean;
      error?: string;
      message?: string;
      verifiedEmail?: string | null;
      spelledNameForReadback?: string | null;
      spelledPhoneForReadback?: string | null;
      spelledEmailForReadback?: string | null;
    };

    expect(draft.success).toBe(false);
    expect(draft.error).toBe('CONFIRMATION_REQUIRED');
    expect(draft.verifiedEmail).toBe('alexjordan99@example.com');
    expect(draft.spelledNameForReadback).toContain('B - I - L - A - A - L');
    expect(draft.spelledPhoneForReadback).toBe('0 - 3 - 0 - 0 - 5 - 5 - 5 - 0 - 1 - 9 - 9');
    expect(draft.spelledEmailForReadback).toContain('J - O - R - D - A - N');
    expect(draft.message).toContain('Phone: 0 - 3 - 0 - 0 - 5 - 5 - 5 - 0 - 1 - 9 - 9;');
    expect(draft.message).not.toContain('then digits:');

    // Caller confirms ONCE on next turn — even if LLM drops spelled* params and drifts back to
    // autocorrected spelling, Confirmed Draft Lock writes the exact confirmed values!
    liveCtx.userTurnCount = 5;
    const finalized = (await bookTool.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Tariq Bilal',
        phone: '03005550199',
        customerEmail: 'alexjorden99@example.com',
        reason: 'General Medical Consultation',
        callerConfirmedDetails: true,
      },
      {} as never,
    )) as { success: boolean; bookingCode?: string };

    expect(finalized.success).toBe(true);
    expect(finalized.bookingCode).toBe('BK001');

    const [storedAfterBook] = await appointmentRepository.listAppointments(northstarContext);
    expect(storedAfterBook?.customerName).toBe('Tariq Bilaal');
    expect(storedAfterBook?.customerEmail).toBe('alexjordan99@example.com');

    // 2) Batched update: draft blocks until caller confirms all edits once
    const updateTool = createUpdateAppointmentTool(liveCtx, booking);
    const updateDraft = (await updateTool.execute(
      {
        bookingId: 'BK001',
        customerName: 'Tariq Bilaal Khan',
        phone: '03005550188',
        customerEmail: 'samirfaroq@example.com', // simulated LLM autocorrect drop
        spelledEmailLetters: 's a m i r f a r o o q at example dot com',
        callerConfirmedDetails: false,
      },
      {} as never,
    )) as {
      success: boolean;
      error?: string;
      verifiedEmail?: string | null;
      spelledEmailForReadback?: string | null;
    };

    expect(updateDraft.success).toBe(false);
    expect(updateDraft.error).toBe('CONFIRMATION_REQUIRED');
    expect(updateDraft.verifiedEmail).toBe('samirfarooq@example.com');
    expect(updateDraft.spelledEmailForReadback).toContain('F - A - R - O - O - Q');

    // DB must remain untouched before final caller confirmation
    const [untouched] = await appointmentRepository.listAppointments(northstarContext);
    expect(untouched?.customerName).toBe('Tariq Bilaal');
    expect(untouched?.customerEmail).toBe('alexjordan99@example.com');

    // Caller confirms ONCE on next turn -> all batched edits saved together
    liveCtx.userTurnCount = 6;
    const updateConfirmed = (await updateTool.execute(
      {
        bookingId: 'BK001',
        customerName: 'Tariq Bilaal Khan',
        phone: '03005550188',
        customerEmail: 'samirfaroq@example.com',
        spelledEmailLetters: 's a m i r f a r o o q at example dot com',
        callerConfirmedDetails: true,
      },
      {} as never,
    )) as { success: boolean; customerName?: string; customerEmail?: string | null };

    expect(updateConfirmed.success).toBe(true);
    expect(updateConfirmed.customerName).toBe('Tariq Bilaal Khan');
    expect(updateConfirmed.customerEmail).toBe('samirfarooq@example.com');
  });

  it('enforces ADDRESS_REQUIRED and includes Service Address in readback when askCallerAddress is true', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const bookingService = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now: DateTime.now().setZone(demoBusiness.timezone),
    });
    const chosen = slots.availableSlots[0]!;

    const onSiteCtx = {
      businessId: NORTHSTAR_BUSINESS_ID,
      callId: 'call-onsite-1',
      userTurnCount: 3,
      askCallerAddress: true,
    };
    const bookTool = createBookAppointmentTool(onSiteCtx, bookingService);

    // Missing address on an on-site service -> blocked with ADDRESS_REQUIRED
    const missingAddress = (await bookTool.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Samir Farooq',
        phone: '03005550199',
        customerEmail: 'samir@example.com',
        reason: 'Heating Repair',
        callerConfirmedDetails: false,
      },
      {} as never,
    )) as { success: boolean; error?: string };

    expect(missingAddress.success).toBe(false);
    expect(missingAddress.error).toBe('ADDRESS_REQUIRED');

    // With customer home address -> readback includes Service Address
    const draftWithAddress = (await bookTool.execute(
      {
        slotId: chosen.slotId,
        customerName: 'Samir Farooq',
        phone: '03005550199',
        customerEmail: 'samir@example.com',
        address: '1204 Oak Ridge Dr, Austin, TX 78704',
        reason: 'Heating Repair',
        callerConfirmedDetails: false,
      },
      {} as never,
    )) as { success: boolean; error?: string; message?: string };

    expect(draftWithAddress.success).toBe(false);
    expect(draftWithAddress.error).toBe('CONFIRMATION_REQUIRED');
    expect(draftWithAddress.message).toContain(
      'Service Address: 1204 Oak Ridge Dr, Austin, TX 78704',
    );
  });

  it('allows confirmed address updates when comma formatting differs from spelled draft', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });
    const bookingService = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const slots = await availability.getAvailableSlots(northstarContext, {
      requestedDay: 'Monday',
      now,
    });
    const booked = await bookingService.bookAppointment(northstarContext, {
      slotId: slots.availableSlots[0]!.slotId,
      customerName: 'Hafiz Abdul Rehman',
      phone: '03283121702',
      customerEmail: 'hafizrehman3321@gmail.com',
      address: 'Old Address, Gujranwala',
      reason: 'AC Repair & Diagnostic',
      idempotencyKey: 'comma-addr-test:1',
      nowIso: now.toUTC().toISO()!,
    });
    expect(booked.success).toBe(true);
    if (!booked.success) return;

    const liveCtx = {
      businessId: NORTHSTAR_BUSINESS_ID,
      callId: 'call-comma-addr',
      userTurnCount: 10,
    };
    const updateTool = createUpdateAppointmentTool(liveCtx, bookingService);

    // Step 1: Draft with spelledAddressLetters (gateway strips commas from spelled reconstruction)
    const draft = (await updateTool.execute(
      {
        bookingId: booked.booking.bookingCode ?? booked.booking.id,
        verificationHint: 'Hafiz Abdul Rehman',
        address: 'Ratta Bajwa, Hamza Town, State Government Boys High School, Gujranwala, Pakistan',
        spelledAddressLetters:
          'R-A-T-T-A B-A-J-W-A, H-A-M-Z-A T-O-W-N, S-T-A-T-E G-O-V-E-R-N-M-E-N-T B-O-Y-S H-I-G-H S-C-H-O-O-L, G-U-J-R-A-N-W-A-L-A, P-A-K-I-S-T-A-N',
        callerConfirmedDetails: false,
      },
      {} as never,
    )) as { success: boolean; error?: string };
    expect(draft.success).toBe(false);
    expect(draft.error).toBe('CONFIRMATION_REQUIRED');

    // Step 2: Caller confirms in next turn; model sends comma-formatted address without repeating spelledAddressLetters
    liveCtx.userTurnCount = 11;
    const confirmed = (await updateTool.execute(
      {
        bookingId: booked.booking.bookingCode ?? booked.booking.id,
        verificationHint: 'Hafiz Abdul Rehman',
        address: 'Ratta Bajwa, Hamza Town, State Government Boys High School, Gujranwala, Pakistan',
        callerConfirmedDetails: true,
      },
      {} as never,
    )) as { success: boolean; address?: string | null };

    expect(confirmed.success).toBe(true);
    expect(confirmed.address).toContain('Ratta Bajwa');
    expect(confirmed.address).toContain('Gujranwala');
  });

  it('reconstructs hyphen-spelled customerName with merged 2-letter pairs and books on first confirmation', async () => {
    const gatewayResult = verifyCallerDetailsGateway({
      customerName: 'Muhammad Abdul Rahman',
      spelledNameLetters: 'M - U - H - A - M - M - A - Da - B - D - U - Lr - A - H - M - A - N',
      phone: '+923283121702',
    });
    expect(gatewayResult.verified.customerName).toBe('Muhammad Abdul Rahman');

    const rawPassedAsName = verifyCallerDetailsGateway({
      customerName: 'M - U - H - A - M - M - A - Da - B - D - U - Lr - A - H - M - A - N',
      phone: '+923283121702',
    });
    expect(rawPassedAsName.verified.customerName).toBe('Muhammadabdulrahman');
  });
});

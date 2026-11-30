import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { demoBusiness } from '../../src/business/demo-business.ts';
import { NORTHSTAR_BUSINESS_ID } from '../../src/db/seed.ts';
import { InMemoryAppointmentRepository } from '../../src/repositories/appointment-repository.ts';
import { InMemoryBusinessRepository } from '../../src/repositories/business-repository.ts';
import { AvailabilityService } from '../../src/services/availability-service.ts';
import { BookingService } from '../../src/services/booking-service.ts';
import { BusinessService } from '../../src/services/business-service.ts';
import { NoopCalendarAdapter } from '../../src/services/google-calendar-adapter.ts';

const context = {
  businessId: NORTHSTAR_BUSINESS_ID,
};

describe('Phase 4 — Dynamic appointment availability', () => {
  it('generates dynamic slots from business hours and skips closed days (Sunday)', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    const now = DateTime.fromISO('2026-11-21T10:00:00', { zone: 'America/Chicago' });

    const sundayResult = await availability.getAvailableSlots(context, {
      requestedDay: 'Sunday',
      now,
    });
    expect(sundayResult.requestedTimeAvailable).toBe(false);
    expect(sundayResult.availableSlots.length).toBeGreaterThan(0);
    expect(sundayResult.availableSlots.every((slot) => slot.day !== 'Sunday')).toBe(true);

    const mondayResult = await availability.getAvailableSlots(context, {
      requestedDay: 'Monday',
      timePreference: 'morning',
      now,
    });
    expect(mondayResult.requestedTimeAvailable).toBe(true);
    expect(mondayResult.availableSlots.length).toBeGreaterThan(0);
    expect(mondayResult.availableSlots.every((slot) => slot.day === 'Monday')).toBe(true);
    expect(mondayResult.availableSlots[0]?.slotId).toMatch(/^slot_/);
    expect(mondayResult.timeZone).toBe('America/Chicago');
  });

  it('supports exact 10:00 AM booking for 120-minute AC installation on Saturday (9 AM open)', async () => {
    const businessWithCatalog = {
      ...demoBusiness,
      serviceCatalog: [
        { id: 'svc-ac-install', name: 'AC installation', durationMinutes: 120, isActive: true },
      ],
    };
    const businessService = new BusinessService(
      new InMemoryBusinessRepository([businessWithCatalog]),
    );
    const appointmentRepository = new InMemoryAppointmentRepository();
    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: new NoopCalendarAdapter(),
    });

    // Friday Nov 20, 2026 at 10 AM -> Saturday Nov 21 opens 9 AM to 2 PM
    const now = DateTime.fromISO('2026-11-20T10:00:00', { zone: 'America/Chicago' });
    const satResult = await availability.getAvailableSlots(context, {
      requestedDay: 'Saturday',
      requestedStartTime: '10:00 AM',
      serviceName: 'AC installation',
      now,
    });

    expect(satResult.requestedTimeAvailable).toBe(true);
    expect(satResult.durationMinutes).toBe(120);
    expect(satResult.availableSlots[0]?.startTime).toBe('10:00 AM');
    expect(satResult.availableSlots[0]?.endTime).toBe('12:00 PM');
  });

  it('marks requestedTimeAvailable=false when requested time conflicts with calendar busy interval', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const busyCalendar = {
      isConfigured: () => true,
      listBusyIntervals: async () => [
        {
          startsAt: DateTime.fromISO('2026-11-23T10:00:00', { zone: 'America/Chicago' })
            .toUTC()
            .toISO()!,
          endsAt: DateTime.fromISO('2026-11-23T11:00:00', { zone: 'America/Chicago' })
            .toUTC()
            .toISO()!,
        },
      ],
      createEvent: async () => ({ eventId: 'evt-1' }),
      cancelEvent: async () => {},
    };

    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: busyCalendar,
    });

    const now = DateTime.fromISO('2026-11-22T10:00:00', { zone: 'America/Chicago' });
    const result = await availability.getAvailableSlots(context, {
      requestedDay: 'Monday',
      requestedStartTime: '10:00 AM',
      now,
    });

    expect(result.requestedTimeAvailable).toBe(false);
    expect(result.availableSlots.length).toBeGreaterThan(0);
    expect(result.availableSlots.some((s) => s.startTime === '10:00 AM')).toBe(false);
  });

  it('fails safely instead of returning unverified slots when Google Calendar is unreachable', async () => {
    const businessService = new BusinessService(new InMemoryBusinessRepository([demoBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();
    const failingCalendar = {
      isConfigured: () => true,
      listBusyIntervals: async () => {
        throw new Error('Google Calendar timeout');
      },
      createEvent: async () => ({ eventId: 'evt-1' }),
      cancelEvent: async () => {},
    };

    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: failingCalendar,
    });

    const now = DateTime.fromISO('2026-11-22T10:00:00', { zone: 'America/Chicago' });
    await expect(
      availability.getAvailableSlots(context, { requestedDay: 'Monday', now }),
    ).rejects.toThrow('Unable to verify live Google Calendar availability');
  });

  it('reconciles manually deleted Google Calendar events to cancelled in DB and frees the slot', async () => {
    const calendarBusiness = {
      ...demoBusiness,
      googleCalendarId: 'clinic@group.calendar.google.com',
    };
    const businessService = new BusinessService(new InMemoryBusinessRepository([calendarBusiness]));
    const appointmentRepository = new InMemoryAppointmentRepository();

    let calendarIsBusy = true;
    const slotStart = DateTime.fromISO('2026-11-23T10:00:00', { zone: 'America/Chicago' })
      .toUTC()
      .toISO()!;
    const slotEnd = DateTime.fromISO('2026-11-23T11:00:00', { zone: 'America/Chicago' })
      .toUTC()
      .toISO()!;

    const dynamicCalendar = {
      isConfigured: () => true,
      listBusyIntervals: async () =>
        calendarIsBusy ? [{ startsAt: slotStart, endsAt: slotEnd }] : [],
      createEvent: async () => ({ eventId: 'evt-manual-delete-1' }),
      cancelEvent: async () => {},
    };

    const availability = new AvailabilityService({
      businessService,
      appointmentRepository,
      calendarAdapter: dynamicCalendar,
    });
    const booking = new BookingService({
      businessService,
      appointmentRepository,
      calendarAdapter: dynamicCalendar,
    });

    // 1) Fetch initial Monday 10:00 AM slot (calendar empty at booking time)
    calendarIsBusy = false;
    const bookNow = DateTime.fromISO('2026-11-22T09:50:00', { zone: 'America/Chicago' });
    const initialSlots = await availability.getAvailableSlots(context, {
      requestedDay: 'Monday',
      requestedStartTime: '10:00 AM',
      now: bookNow,
    });
    const tenAmSlot = initialSlots.availableSlots.find((s) => s.startTime === '10:00 AM');
    expect(tenAmSlot).toBeDefined();

    // 2) Book it and sync to Google Calendar
    const booked = await booking.bookAppointment(context, {
      slotId: tenAmSlot!.slotId,
      customerName: 'Test Patient',
      phone: '214-555-0199',
      reason: 'Checkup',
      idempotencyKey: 'reconcile-test:1',
      nowIso: bookNow.toUTC().toISO()!,
    });
    expect(booked.success).toBe(true);
    if (!booked.success) return;

    // Backdate createdAt > 90s ago so grace window is satisfied
    const stored = await appointmentRepository.getAppointmentById(context, booked.booking.id);
    expect(stored?.googleEventId).toBe('evt-manual-delete-1');
    if (stored) {
      stored.createdAt = bookNow.toUTC().toISO()!;
    }

    // 3) Simulate manual deletion from Google Calendar (calendarIsBusy = false)
    calendarIsBusy = false;

    const checkNow = DateTime.fromISO('2026-11-22T10:00:00', { zone: 'America/Chicago' });
    const result = await availability.getAvailableSlots(context, {
      requestedDay: 'Monday',
      requestedStartTime: '10:00 AM',
      now: checkNow,
    });

    expect(result.requestedTimeAvailable).toBe(true);
    expect(result.availableSlots.some((s) => s.startTime === '10:00 AM')).toBe(true);

    const after = await appointmentRepository.getAppointmentById(context, booked.booking.id);
    expect(after?.status).toBe('cancelled');
  });
});

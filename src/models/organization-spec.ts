import { z } from 'zod';
import { NORTHSTAR_BUSINESS_ID } from '../db/seed.ts';
import type { BusinessHoursMap, BusinessProfile, ServiceGuidanceItem } from './business.ts';

export const bookingTypeSchema = z.enum([
  'appointment',
  'consultation',
  'service_request',
  'room_reservation',
  'rental',
  'class_enrollment',
  'custom',
]);

export const offeringTypeSchema = z.enum([
  'service',
  'product',
  'package',
  'subscription',
  'consultation',
  'contract',
  'solution',
  'custom',
]);

export const pricingModelSchema = z.enum([
  'fixed',
  'starting_at',
  'range',
  'quote_only',
  'subscription',
  'tiered',
  'custom',
]);

export const fulfillmentActionSchema = z.enum([
  'booking',
  'quotation',
  'order_request',
  'enquiry',
  'support_request',
  'human_transfer',
  'custom',
]);

export const workflowTypeSchema = z.enum([
  'appointment_booking',
  'sales_enquiry',
  'quotation',
  'order_intake',
  'support_request',
  'complaint_handling',
  'lead_qualification',
  'department_routing',
  'custom',
]);

export const routingActionSchema = z.enum([
  'transfer_human',
  'capture_callback',
  'route_workflow',
  'escalate_emergency',
]);

export const serviceRequestTypeSchema = z.enum([
  'quote',
  'complaint',
  'support_ticket',
  'order_request',
  'repair_dispatch',
  'general_enquiry',
  'custom',
]);

export const fulfillmentModeSchema = z.enum(['in_person', 'on_site', 'virtual', 'hybrid']);

export const afterHoursBehaviorSchema = z.enum([
  'book_next_available',
  'capture_callback_lead',
  'inform_hours_only',
]);

export const serviceRuleSchema = z
  .object({
    eligibility: z.string().optional(),
    requirements: z.array(z.string().min(1)).optional(),
    restrictions: z.array(z.string().min(1)).optional(),
  })
  .optional();

export const organizationServiceSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1, 'Service name is required'),
  description: z.string().min(1).optional(),
  category: z.string().min(1).optional(),
  bookingType: bookingTypeSchema.default('appointment'),
  durationMinutes: z.number().int().min(5).max(1440).default(60),
  priceDisplay: z.string().min(1).optional(),
  isActive: z.boolean().default(true),
  intakeQuestions: z.array(z.string().min(1)).default([]),
  requiredCallerFields: z.array(z.string().min(1)).default(['fullName', 'phone', 'email']),
  rules: serviceRuleSchema,
});

export const organizationOfferingSchema = z.object({
  id: z.string().min(1, 'Offering id is required'),
  name: z.string().min(1, 'Offering name is required'),
  type: offeringTypeSchema.default('service'),
  description: z.string().min(1).optional(),
  category: z.string().min(1).optional(),
  priceDisplay: z.string().min(1).optional(),
  pricingModel: pricingModelSchema.default('quote_only'),
  currency: z.string().min(3).max(5).default('USD'),
  isActive: z.boolean().default(true),
  durationMinutes: z.number().int().min(5).max(1440).optional(),
  availabilityNotes: z.string().min(1).optional(),
  eligibility: z.string().min(1).optional(),
  features: z.array(z.string().min(1)).default([]),
  customerRequirements: z.array(z.string().min(1)).default([]),
  salesQuestions: z.array(z.string().min(1)).default([]),
  qualificationCriteria: z.array(z.string().min(1)).default([]),
  fulfillmentAction: fulfillmentActionSchema.default('enquiry'),
  departmentId: z.string().min(1).optional(),
  workflowId: z.string().min(1).optional(),
  requiredCapabilities: z.array(z.string().min(1)).default([]),
});

export const workflowSpecSchema = z.object({
  id: z.string().min(1, 'Workflow id is required'),
  name: z.string().min(1, 'Workflow name is required'),
  type: workflowTypeSchema.default('sales_enquiry'),
  description: z.string().min(1).optional(),
  enabled: z.boolean().default(true),
  steps: z.array(z.string().min(1)).min(1, 'Workflow must define at least one step'),
  requiredCapabilities: z.array(z.string().min(1)).default([]),
  requiredCallerFields: z.array(z.string().min(1)).default(['fullName', 'phone']),
  defaultDepartmentId: z.string().min(1).optional(),
  allowedOfferingTypes: z.array(offeringTypeSchema).optional(),
});

export const departmentSpecSchema = z.object({
  id: z.string().min(1, 'Department id is required'),
  name: z.string().min(1, 'Department name is required'),
  description: z.string().min(1).optional(),
  transferPhone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  hoursOverride: z.string().optional(),
  isDefault: z.boolean().default(false),
  handlesWorkflows: z.array(z.string().min(1)).default([]),
});

export const routingRuleSpecSchema = z.object({
  id: z.string().min(1, 'Routing rule id is required'),
  name: z.string().min(1, 'Routing rule name is required'),
  triggerCondition: z.string().min(3, 'Routing trigger condition is required'),
  targetDepartmentId: z.string().min(1, 'Target department id is required'),
  action: routingActionSchema.default('transfer_human'),
  priority: z.number().int().min(1).max(100).default(10),
});

export const privacyAndConsentSchema = z.object({
  recordingEnabled: z.boolean().default(false),
  consentAnnouncementRequired: z.boolean().default(false),
  consentMessage: z.string().optional(),
  retentionDays: z.number().int().min(1).max(3650).default(90),
  piiRedactionEnabled: z.boolean().default(true),
  complianceFrameworks: z.array(z.string().min(1)).default([]),
  restrictedDataTopics: z.array(z.string().min(1)).default([]),
});

export const serviceRequestsSpecSchema = z.object({
  enabled: z.boolean().default(false),
  allowedTypes: z.array(serviceRequestTypeSchema).default(['general_enquiry']),
  defaultPriority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  requiredFields: z.array(z.string().min(1)).default(['fullName', 'phone', 'reason']),
  requiredCapabilities: z.array(z.string().min(1)).default([]),
  slaResponseNote: z.string().optional(),
});

export const staffMemberSchema = z.object({
  name: z.string().min(1),
  role: z.string().min(1),
  qualifications: z.string().optional(),
  assignedServices: z.array(z.string().min(1)).default([]),
});

export const faqItemSchema = z.object({
  question: z.string().min(1),
  answer: z.string().min(1),
  category: z.string().optional(),
});

export const businessHoursSpecSchema = z.object({
  monday: z.string().min(1),
  tuesday: z.string().min(1),
  wednesday: z.string().min(1),
  thursday: z.string().min(1),
  friday: z.string().min(1),
  saturday: z.string().min(1),
  sunday: z.string().min(1),
  holidays: z.array(z.string().min(1)).default([]),
  afterHoursBehavior: afterHoursBehaviorSchema.default('book_next_available'),
});

export const organizationSpecSchema = z
  .object({
    schemaVersion: z.enum(['1.0', '2.0']).default('1.0'),

    // 1. Organization Profile
    organization: z.object({
      id: z.string().uuid().optional(),
      name: z.string().min(2, 'Organization name is required'),
      type: z.string().min(2, 'Organization type/industry is required'),
      description: z.string().min(10, 'Organization description must be at least 10 characters'),
      location: z.string().min(2, 'Primary location/address is required'),
      timezone: z.string().min(3, 'Valid IANA timezone is required (e.g. Asia/Karachi)'),
      contactPhone: z.string().optional(),
      contactEmail: z.string().email().optional().or(z.literal('')),
      website: z.string().optional(),
      serviceAreas: z.array(z.string().min(1)).min(1, 'At least one service area/branch is required'),
    }),

    // 2. Business Hours (+ holidays & after-hours behavior)
    businessHours: businessHoursSpecSchema,

    // 3. Services Catalogue (v1.0 backward-compatible; optional when v2.0 offerings are defined)
    services: z.array(organizationServiceSchema).default([]),

    // 3b. Universal Offerings Catalogue (v2.0 — products, services, packages, subscriptions, solutions, contracts)
    offerings: z.array(organizationOfferingSchema).optional(),

    // 4. Staff & Team (optional)
    staff: z.array(staffMemberSchema).default([]),

    // 5. Availability (optional)
    availability: z
      .object({
        defaultDurationMinutes: z.number().int().min(5).max(1440).default(60),
        breaks: z.array(z.string().min(1)).default([]),
        blockedDates: z.array(z.string().min(1)).default([]),
      })
      .default({
        defaultDurationMinutes: 60,
        breaks: [],
        blockedDates: [],
      }),

    // 6. Booking Rules
    bookingRules: z
      .object({
        allowBooking: z.boolean().default(true),
        allowReschedule: z.boolean().default(true),
        allowCancel: z.boolean().default(true),
        allowLeadCapture: z.boolean().default(true),
        minAdvanceNoticeMinutes: z.number().int().min(0).default(30),
        requireReadbackConfirmation: z.boolean().default(true),
      })
      .default({
        allowBooking: true,
        allowReschedule: true,
        allowCancel: true,
        allowLeadCapture: true,
        minAdvanceNoticeMinutes: 30,
        requireReadbackConfirmation: true,
      }),

    // 7. FAQs (optional)
    faqs: z.array(faqItemSchema).default([]),

    // 8. Customer / Caller Information & Domain Terminology
    customerInfo: z.object({
      callerLabel: z.string().min(1).default('Client'),
      locationLabel: z.string().min(1).default('Location'),
      bookingUnit: z.string().min(1).default('Appointment'),
      fulfillmentMode: fulfillmentModeSchema.default('in_person'),
      askCallerAddress: z.boolean().default(false),
      requiredFields: z.array(z.string().min(1)).default(['fullName', 'phone', 'email']),
    }),

    // 9. Escalation & Policies
    escalationRules: z.object({
      emergencyPolicy: z.string().min(10, 'Emergency or escalation policy is required'),
      pricingPolicy: z.string().min(10, 'Pricing policy is required'),
      humanTransferTriggers: z.array(z.string().min(1)).default([]),
      transferPhone: z.string().optional(),
      acceptedPaymentMethods: z.array(z.string().min(1)).default([]),
    }),

    // 10. Communication Preferences
    communication: z
      .object({
        emailConfirmation: z.boolean().default(true),
        whatsappConfirmation: z.boolean().default(true),
        phoneCallback: z.boolean().default(true),
      })
      .default({
        emailConfirmation: true,
        whatsappConfirmation: true,
        phoneCallback: true,
      }),

    // 11. AI Instructions
    aiInstructions: z.object({
      assistantName: z.string().min(1, 'Assistant name is required'),
      voice: z.string().min(1).default('Aoede'),
      tone: z.string().min(3).default('warm, concise, and professional'),
      languages: z.array(z.string().min(1)).min(1).default(['English']),
      defaultLanguage: z.string().min(1).default('English'),
      greeting: z.string().min(5).optional(),
      prohibitedClaims: z.array(z.string().min(1)).default([]),
    }),

    // --- Enterprise v2.0 Optional Sections ---
    workflows: z.array(workflowSpecSchema).optional(),
    departments: z.array(departmentSpecSchema).optional(),
    routingRules: z.array(routingRuleSpecSchema).optional(),
    privacyAndConsent: privacyAndConsentSchema.optional(),
    serviceRequests: serviceRequestsSpecSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const activeServices = data.services.filter((s) => s.isActive);
    const activeOfferings = (data.offerings ?? []).filter((o) => o.isActive);
    const hasSupportOrWorkflows =
      Boolean(data.serviceRequests?.enabled) ||
      (data.workflows ?? []).some((w) => w.enabled);
    if (activeServices.length === 0 && activeOfferings.length === 0 && !hasSupportOrWorkflows) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['services'],
        message:
          'At least one active service, offering, enabled workflow, or enabled serviceRequests section must be configured',
      });
    }
  });

export type OrganizationSpec = z.infer<typeof organizationSpecSchema>;
export type OrganizationOffering = z.infer<typeof organizationOfferingSchema>;
export type WorkflowSpec = z.infer<typeof workflowSpecSchema>;
export type DepartmentSpec = z.infer<typeof departmentSpecSchema>;
export type RoutingRuleSpec = z.infer<typeof routingRuleSpecSchema>;
export type PrivacyAndConsentSpec = z.infer<typeof privacyAndConsentSchema>;
export type ServiceRequestsSpec = z.infer<typeof serviceRequestsSpecSchema>;

export function parseOrganizationSpec(raw: unknown):
  | { success: true; data: OrganizationSpec }
  | { success: false; errors: string[] } {
  const result = organizationSpecSchema.safeParse(raw);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const errors = result.error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
    return `${path}: ${issue.message}`;
  });
  if (raw && typeof raw === 'object') {
    const obj = raw as {
      services?: unknown;
      offerings?: unknown;
      workflows?: unknown;
      serviceRequests?: { enabled?: unknown };
    };
    const hasServices = Array.isArray(obj.services) && obj.services.length > 0;
    const hasOfferings = Array.isArray(obj.offerings) && obj.offerings.length > 0;
    const hasWorkflows = Array.isArray(obj.workflows) && obj.workflows.length > 0;
    const hasServiceRequests = Boolean(obj.serviceRequests?.enabled);
    if (
      !hasServices &&
      !hasOfferings &&
      !hasWorkflows &&
      !hasServiceRequests &&
      !errors.some((e) => e.startsWith('services'))
    ) {
      errors.push(
        'services: At least one active service, offering, enabled workflow, or enabled serviceRequests section must be configured',
      );
    }
  }
  return { success: false, errors };
}

export function toBusinessProfile(spec: OrganizationSpec): BusinessProfile {
  const activeServices = spec.services.filter((s) => s.isActive);
  const activeOfferings = (spec.offerings ?? []).filter((o) => o.isActive);
  const hours: BusinessHoursMap = {
    monday: spec.businessHours.monday,
    tuesday: spec.businessHours.tuesday,
    wednesday: spec.businessHours.wednesday,
    thursday: spec.businessHours.thursday,
    friday: spec.businessHours.friday,
    saturday: spec.businessHours.saturday,
    sunday: spec.businessHours.sunday,
  };

  const serviceNames =
    activeServices.length > 0
      ? activeServices.map((s) => s.name)
      : activeOfferings.map((o) => o.name);

  const serviceGuidance: ServiceGuidanceItem[] =
    activeServices.length > 0
      ? activeServices
          .filter((s) => s.intakeQuestions.length > 0)
          .map((s) => ({
            serviceName: s.name,
            intakeQuestions: s.intakeQuestions,
          }))
      : activeOfferings
          .filter((o) => o.salesQuestions.length > 0)
          .map((o) => ({
            serviceName: o.name,
            intakeQuestions: o.salesQuestions,
          }));

  return {
    id: spec.organization.id ?? NORTHSTAR_BUSINESS_ID,
    name: spec.organization.name,
    receptionistName: spec.aiInstructions.assistantName,
    description: spec.organization.description,
    location: spec.organization.location,
    timezone: spec.organization.timezone,
    serviceAreas: spec.organization.serviceAreas,
    hours,
    services: serviceNames,
    serviceGuidance,
    emergencyPolicy: spec.escalationRules.emergencyPolicy,
    pricingPolicy: spec.escalationRules.pricingPolicy,
    appointmentDurationMinutes: spec.availability.defaultDurationMinutes,
    aiVoice: spec.aiInstructions.voice,
    supportedLanguages: spec.aiInstructions.languages,
  };
}

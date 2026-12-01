import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  compileNotificationLabels,
  compileOrganizationPrompt,
  summarizeOrganizationSpec,
} from '../../src/config/organization-compiler.ts';
import {
  CAPABILITY_REGISTRY,
  getImplementedCapabilityIds,
  validateOrganizationConfig,
} from '../../src/config/organization-validator.ts';
import { parseOrganizationSpec } from '../../src/models/organization-spec.ts';

describe('Universal Single-Tenant Organization Configuration', () => {
  it('validates and compiles the backed-up CareFirst Medical Clinic config with zero regression', () => {
    const raw = JSON.parse(
      readFileSync(resolve(process.cwd(), 'config/org-carefirst-clinic.json'), 'utf8'),
    ) as unknown;
    const parsed = parseOrganizationSpec(raw);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const prompt = compileOrganizationPrompt(parsed.data);
    expect(prompt).toContain('CareFirst Medical Clinic');
    expect(prompt).toContain('Main Medical Plaza, City Center');
    expect(prompt).toContain('General Medical Consultation');
    expect(prompt).toContain('Refer to callers as "Patient"');
    expect(prompt).toContain('Do NOT ask for the Patient\'s home address');

    const labels = compileNotificationLabels(parsed.data);
    expect(labels.callerLabel).toBe('Patient');
    expect(labels.locationLabel).toBe('Clinic Location');
    expect(labels.askCallerAddress).toBe(false);
  });

  it('validates and compiles the active USA HVAC config (Stan\'s Heating, Air, Plumbing & Electrical)', () => {
    const raw = JSON.parse(
      readFileSync(resolve(process.cwd(), 'config/organization.json'), 'utf8'),
    ) as unknown;
    const parsed = parseOrganizationSpec(raw);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const prompt = compileOrganizationPrompt(parsed.data);
    expect(prompt).toContain("Stan's Heating, Air, Plumbing & Electrical");
    expect(prompt).toContain('6016 Dillard Circle, Austin, TX 78752');
    expect(prompt).toContain('AC Repair & Diagnostics');
    expect(prompt).toContain('Refer to callers as "Homeowner"');
    expect(prompt).toContain("Collect the Homeowner's Service Address before booking.");

    const labels = compileNotificationLabels(parsed.data);
    expect(labels.callerLabel).toBe('Homeowner');
    expect(labels.locationLabel).toBe('Service Address');
    expect(labels.askCallerAddress).toBe(true);
  });

  it('validates the blank universal master template cleanly', () => {
    const raw = JSON.parse(
      readFileSync(resolve(process.cwd(), 'config/organization.template.json'), 'utf8'),
    ) as unknown;
    const parsed = parseOrganizationSpec(raw);
    expect(parsed.success).toBe(true);
  });

  it('adapts to a completely different industry (Auto Workshop) with zero code changes', () => {
    const autoWorkshopConfig = {
      schemaVersion: '1.0',
      organization: {
        name: 'Apex Auto Care & Diagnostics',
        type: 'auto_workshop',
        description:
          'Apex Auto Care provides oil changes, brake servicing, computer engine diagnostics, and AC repair for all sedans and SUVs.',
        location: 'Industrial Area Block 4, Lahore',
        timezone: 'Asia/Karachi',
        serviceAreas: ['Gulberg', 'DHA', 'Model Town'],
      },
      businessHours: {
        monday: '9 AM to 7 PM',
        tuesday: '9 AM to 7 PM',
        wednesday: '9 AM to 7 PM',
        thursday: '9 AM to 7 PM',
        friday: '9 AM to 7 PM',
        saturday: '10 AM to 5 PM',
        sunday: 'Closed',
        afterHoursBehavior: 'capture_callback_lead',
      },
      services: [
        {
          name: 'Full Synthetic Oil Change',
          bookingType: 'service_request',
          durationMinutes: 45,
          priceDisplay: 'PKR 6,500',
          intakeQuestions: ['What is your vehicle make, model, and year?'],
        },
        {
          name: 'Brake Pad & Rotor Inspection',
          bookingType: 'service_request',
          durationMinutes: 60,
          priceDisplay: 'PKR 2,000 inspection fee',
          intakeQuestions: ['Are you hearing squeaking or grinding when braking?'],
        },
      ],
      staff: [
        {
          name: 'Ustad Tariq',
          role: 'Lead Diagnostic Technician',
          assignedServices: ['Brake Pad & Rotor Inspection'],
        },
      ],
      faqs: [
        {
          question: 'Do you service hybrid cars?',
          answer: 'Yes, we service both petrol and hybrid vehicles.',
        },
      ],
      customerInfo: {
        callerLabel: 'Customer',
        locationLabel: 'Workshop Bay',
        bookingUnit: 'Service Slot',
        fulfillmentMode: 'in_person',
        askCallerAddress: false,
      },
      escalationRules: {
        emergencyPolicy:
          'If the vehicle is smoking or leaking fuel, instruct the caller to turn off the engine immediately and call roadside assistance.',
        pricingPolicy: 'Share only listed service fees; parts replacement is quoted after inspection.',
        acceptedPaymentMethods: ['Cash', 'Card', 'JazzCash'],
      },
      aiInstructions: {
        assistantName: 'Zain',
        voice: 'Puck',
        languages: ['English', 'Urdu'],
        defaultLanguage: 'English',
        prohibitedClaims: ['Never quote exact part replacement costs before physical inspection.'],
      },
    };

    const parsed = parseOrganizationSpec(autoWorkshopConfig);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const prompt = compileOrganizationPrompt(parsed.data);
    expect(prompt).toContain('Apex Auto Care & Diagnostics');
    expect(prompt).toContain('Full Synthetic Oil Change');
    expect(prompt).toContain('What is your vehicle make, model, and year?');
    expect(prompt).toContain('Ustad Tariq');
    expect(prompt).toContain('Do you service hybrid cars?');
    expect(prompt).toContain('JazzCash');
    expect(prompt).toContain('Refer to callers as "Customer"');

    const summary = summarizeOrganizationSpec(parsed.data);
    expect(summary.industry).toBe('auto_workshop');
    expect(summary.activeServicesCount).toBe(2);
    expect(summary.staffCount).toBe(1);
    expect(summary.faqsCount).toBe(1);
  });

  it('rejects invalid organization configs with clear field paths', () => {
    const parsed = parseOrganizationSpec({
      schemaVersion: '1.0',
      organization: { name: '', type: 'clinic', description: 'short', location: '', timezone: '' },
      services: [],
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.errors.length).toBeGreaterThan(0);
    expect(parsed.errors.some((e) => e.startsWith('organization.name'))).toBe(true);
    expect(parsed.errors.some((e) => e.startsWith('services'))).toBe(true);
  });

  it('validates v1.0 CareFirst Medical Clinic, Stan\'s HVAC, and v2.0 universal template across all 3 levels', () => {
    expect(getImplementedCapabilityIds()).toHaveLength(9);
    expect(CAPABILITY_REGISTRY.createSupportTicket?.status).toBe('not_implemented');
    expect(CAPABILITY_REGISTRY.createOrder?.status).toBe('not_implemented');

    for (const relPath of [
      'config/org-carefirst-clinic.json',
      'config/org-stans-hvac.json',
      'config/organization.template.json',
    ]) {
      const raw = JSON.parse(readFileSync(resolve(process.cwd(), relPath), 'utf8')) as unknown;
      const report = validateOrganizationConfig(raw);
      expect(report.valid, `${relPath} errors: ${JSON.stringify(report.errors)}`).toBe(true);
      expect(report.schemaValid).toBe(true);
      expect(report.capabilityValid).toBe(true);
      expect(report.configValid).toBe(true);
    }
  });

  it('validates an IT Support Company v2.0 config and flags unimplemented createSupportTicket capability', () => {
    const itSupportBase = {
      schemaVersion: '2.0',
      organization: {
        name: 'CloudGuard IT Solutions',
        type: 'it_support',
        description: 'Managed IT support, cloud infrastructure, and cybersecurity services for businesses.',
        location: 'Dallas, TX',
        timezone: 'America/Chicago',
        serviceAreas: ['Dallas', 'Remote Nationwide'],
      },
      businessHours: {
        monday: '8 AM to 8 PM',
        tuesday: '8 AM to 8 PM',
        wednesday: '8 AM to 8 PM',
        thursday: '8 AM to 8 PM',
        friday: '8 AM to 8 PM',
        saturday: '9 AM to 5 PM',
        sunday: 'Closed',
      },
      offerings: [
        {
          id: 'off_managed_it',
          name: 'Managed IT Support Subscription',
          type: 'subscription',
          pricingModel: 'subscription',
          priceDisplay: 'Per-seat monthly plan quoted by account team',
          salesQuestions: ['How many workstations or users need coverage?'],
          fulfillmentAction: 'support_request',
          departmentId: 'dept_support',
          workflowId: 'wf_it_support',
          requiredCapabilities: ['captureLead', 'requestHumanTransfer'],
        },
      ],
      departments: [
        {
          id: 'dept_support',
          name: 'Technical Support Desk',
          transferPhone: '+1-555-010-2001',
          isDefault: true,
        },
      ],
      workflows: [
        {
          id: 'wf_it_support',
          name: 'IT Support Request Intake',
          type: 'support_request',
          enabled: true,
          steps: ['Identify caller and issue', 'Assess urgency', 'Capture request or transfer'],
          requiredCapabilities: ['captureLead', 'requestHumanTransfer'],
          defaultDepartmentId: 'dept_support',
        },
      ],
      routingRules: [
        {
          id: 'route_p1_outage',
          name: 'Escalate Critical Outage',
          triggerCondition: 'Caller reports full server or network outage',
          targetDepartmentId: 'dept_support',
          action: 'transfer_human',
          priority: 1,
        },
      ],
      serviceRequests: {
        enabled: true,
        allowedTypes: ['support_ticket', 'general_enquiry'],
        defaultPriority: 'high',
        requiredCapabilities: ['createSupportTicket'],
      },
      customerInfo: {
        callerLabel: 'Client',
        locationLabel: 'Company',
        bookingUnit: 'Support Session',
        fulfillmentMode: 'virtual',
        askCallerAddress: false,
      },
      escalationRules: {
        emergencyPolicy: 'Escalate active security breaches or full network outages to on-call engineers immediately.',
        pricingPolicy: 'Share only approved subscription tiers; custom SLAs are quoted by sales.',
      },
      aiInstructions: {
        assistantName: 'Alex',
        voice: 'Aoede',
        languages: ['English'],
        defaultLanguage: 'English',
      },
    };

    // Level 2 must block because serviceRequests requires unimplemented createSupportTicket
    const blocked = validateOrganizationConfig(itSupportBase);
    expect(blocked.valid).toBe(false);
    expect(blocked.schemaValid).toBe(true);
    expect(blocked.capabilityValid).toBe(false);
    expect(blocked.unavailableCapabilitiesRequested).toContain('createSupportTicket');

    // Once scoped to implemented intake capability (captureLead), all 3 levels pass
    const ready = validateOrganizationConfig({
      ...itSupportBase,
      serviceRequests: {
        ...itSupportBase.serviceRequests,
        requiredCapabilities: ['captureLead'],
      },
    });
    expect(ready.valid).toBe(true);
    expect(ready.implementedCapabilitiesUsed).toContain('captureLead');
  });

  it('validates a Product-Selling / Wholesale Enterprise v2.0 config with zero services and flags unimplemented order/payment capabilities', () => {
    const wholesaleConfig = {
      schemaVersion: '2.0',
      organization: {
        name: 'PrimePack Industrial Supply',
        type: 'wholesale_distribution',
        description: 'B2B wholesale supplier of commercial packaging materials, pallets, and bulk supply contracts.',
        location: 'Chicago, IL',
        timezone: 'America/Chicago',
        serviceAreas: ['Midwest US', 'Nationwide Freight'],
      },
      businessHours: {
        monday: '7 AM to 5 PM',
        tuesday: '7 AM to 5 PM',
        wednesday: '7 AM to 5 PM',
        thursday: '7 AM to 5 PM',
        friday: '7 AM to 5 PM',
        saturday: 'Closed',
        sunday: 'Closed',
      },
      services: [],
      offerings: [
        {
          id: 'off_bulk_cartons',
          name: 'Corrugated Shipping Cartons (Bulk Pallets)',
          type: 'product',
          pricingModel: 'tiered',
          priceDisplay: 'Volume-tiered wholesale pricing quoted by sales',
          salesQuestions: ['What carton dimensions and pallet quantity do you need?'],
          fulfillmentAction: 'quotation',
          departmentId: 'dept_wholesale',
          workflowId: 'wf_bulk_quote',
          requiredCapabilities: ['getBusinessInformation', 'captureLead'],
        },
        {
          id: 'off_annual_supply',
          name: 'Annual Supply Contract',
          type: 'contract',
          pricingModel: 'quote_only',
          fulfillmentAction: 'quotation',
          departmentId: 'dept_wholesale',
          workflowId: 'wf_bulk_quote',
          requiredCapabilities: ['captureLead'],
        },
      ],
      departments: [
        {
          id: 'dept_wholesale',
          name: 'Wholesale Sales Desk',
          transferPhone: '+1-555-010-3001',
          isDefault: true,
        },
      ],
      workflows: [
        {
          id: 'wf_bulk_quote',
          name: 'Bulk Product Enquiry & Quote Intake',
          type: 'quotation',
          enabled: true,
          steps: ['Identify product SKU/category', 'Collect volume and delivery zip', 'Capture quote lead'],
          requiredCapabilities: ['getBusinessInformation', 'captureLead'],
          defaultDepartmentId: 'dept_wholesale',
          allowedOfferingTypes: ['product', 'package', 'contract'],
        },
      ],
      customerInfo: {
        callerLabel: 'Buyer',
        locationLabel: 'Delivery Warehouse',
        bookingUnit: 'Quote Consultation',
        fulfillmentMode: 'hybrid',
        askCallerAddress: false,
      },
      escalationRules: {
        emergencyPolicy: 'Escalate urgent freight delays or damaged shipments to warehouse dispatch.',
        pricingPolicy: 'Provide only approved catalog tiers; custom bulk discounts require sales approval.',
      },
      aiInstructions: {
        assistantName: 'Maya',
        voice: 'Aoede',
        languages: ['English'],
        defaultLanguage: 'English',
      },
    };

    const validReport = validateOrganizationConfig(wholesaleConfig);
    expect(validReport.valid).toBe(true);
    expect(validReport.schemaVersion).toBe('2.0');

    // Requesting unimplemented createOrder + processPayment must be blocked at Level 2
    const unimplementedOrder = validateOrganizationConfig({
      ...wholesaleConfig,
      workflows: [
        {
          ...wholesaleConfig.workflows[0]!,
          requiredCapabilities: ['createOrder', 'processPayment'],
        },
      ],
    });
    expect(unimplementedOrder.valid).toBe(false);
    expect(unimplementedOrder.capabilityValid).toBe(false);
    expect(unimplementedOrder.unavailableCapabilitiesRequested).toEqual(
      expect.arrayContaining(['createOrder', 'processPayment']),
    );
  });

  it('validates a Consulting / Professional-Services v2.0 config and enforces Level 3 cross-references and consent checks', () => {
    const consultingConfig = {
      schemaVersion: '2.0',
      organization: {
        name: 'StratBridge Advisory Group',
        type: 'consulting',
        description: 'Executive business strategy, financial advisory, and operational transformation consulting.',
        location: 'New York, NY',
        timezone: 'America/New_York',
        serviceAreas: ['New York', 'Global Virtual'],
      },
      businessHours: {
        monday: '9 AM to 6 PM',
        tuesday: '9 AM to 6 PM',
        wednesday: '9 AM to 6 PM',
        thursday: '9 AM to 6 PM',
        friday: '9 AM to 5 PM',
        saturday: 'Closed',
        sunday: 'Closed',
      },
      offerings: [
        {
          id: 'off_exec_consult',
          name: 'Executive Strategy Consultation',
          type: 'consultation',
          pricingModel: 'fixed',
          durationMinutes: 60,
          fulfillmentAction: 'booking',
          departmentId: 'dept_advisory',
          workflowId: 'wf_consult_book',
          requiredCapabilities: ['getAvailableAppointments', 'bookAppointment'],
        },
        {
          id: 'off_retainer_pkg',
          name: 'Quarterly Advisory Retainer',
          type: 'package',
          pricingModel: 'subscription',
          fulfillmentAction: 'enquiry',
          departmentId: 'dept_advisory',
          workflowId: 'wf_consult_book',
          requiredCapabilities: ['captureLead'],
        },
      ],
      departments: [
        {
          id: 'dept_advisory',
          name: 'Advisory Partners',
          transferPhone: '+1-555-010-4001',
          isDefault: true,
        },
      ],
      workflows: [
        {
          id: 'wf_consult_book',
          name: 'Consultation Scheduling',
          type: 'appointment_booking',
          enabled: true,
          steps: ['Qualify advisory need', 'Check partner availability', 'Confirm and book'],
          requiredCapabilities: ['getAvailableAppointments', 'bookAppointment'],
          defaultDepartmentId: 'dept_advisory',
        },
      ],
      routingRules: [
        {
          id: 'route_partner',
          name: 'Route Enterprise Retainers',
          triggerCondition: 'Caller asks for a senior partner regarding a multi-quarter retainer',
          targetDepartmentId: 'dept_advisory',
          action: 'transfer_human',
          priority: 5,
        },
      ],
      privacyAndConsent: {
        recordingEnabled: true,
        consentAnnouncementRequired: true,
        consentMessage: 'This call may be recorded for quality assurance and compliance.',
        retentionDays: 180,
        piiRedactionEnabled: true,
        complianceFrameworks: ['GDPR'],
      },
      customerInfo: {
        callerLabel: 'Client',
        locationLabel: 'Office',
        bookingUnit: 'Consultation',
        fulfillmentMode: 'virtual',
        askCallerAddress: false,
      },
      escalationRules: {
        emergencyPolicy: 'Escalate urgent regulatory or press inquiries directly to the managing partner.',
        pricingPolicy: 'Share only approved consultation rates; retainer proposals are issued in writing.',
      },
      aiInstructions: {
        assistantName: 'Clara',
        voice: 'Aoede',
        languages: ['English'],
        defaultLanguage: 'English',
      },
    };

    const validReport = validateOrganizationConfig(consultingConfig);
    expect(validReport.valid).toBe(true);

    // Level 3 must catch broken department reference + missing consentMessage
    const brokenConfig = validateOrganizationConfig({
      ...consultingConfig,
      routingRules: [
        {
          ...consultingConfig.routingRules[0]!,
          targetDepartmentId: 'dept_nonexistent',
        },
      ],
      privacyAndConsent: {
        ...consultingConfig.privacyAndConsent,
        consentMessage: '',
      },
    });
    expect(brokenConfig.valid).toBe(false);
    expect(brokenConfig.schemaValid).toBe(true);
    expect(brokenConfig.capabilityValid).toBe(true);
    expect(brokenConfig.configValid).toBe(false);
    expect(brokenConfig.errors.map((e) => e.code)).toEqual(
      expect.arrayContaining(['UNKNOWN_DEPARTMENT_REF', 'MISSING_CONSENT_MESSAGE']),
    );
  });

  it('enforces honest liveCallTransfer capability, duplicate ID checks, support-only orgs, and feature-flagged v2.0 compiler', () => {
    // 1) Honest capability registry
    expect(CAPABILITY_REGISTRY.requestHumanTransfer?.description).toContain(
      'does NOT execute live SIP call transfer',
    );
    expect(CAPABILITY_REGISTRY.liveCallTransfer?.status).toBe('not_implemented');

    // 2) Support-only / general-reception organization with zero services & zero offerings passes
    const supportOnlyReport = validateOrganizationConfig({
      schemaVersion: '2.0',
      organization: {
        name: 'Civic Helpdesk & General Reception',
        type: 'general_reception',
        description: 'Central enquiry, callback intake, and general caller assistance desk.',
        location: 'Karachi, Pakistan',
        timezone: 'Asia/Karachi',
        serviceAreas: ['Karachi'],
      },
      businessHours: {
        monday: '9 AM to 5 PM',
        tuesday: '9 AM to 5 PM',
        wednesday: '9 AM to 5 PM',
        thursday: '9 AM to 5 PM',
        friday: '9 AM to 5 PM',
        saturday: 'Closed',
        sunday: 'Closed',
      },
      services: [],
      serviceRequests: {
        enabled: true,
        allowedTypes: ['general_enquiry'],
        requiredCapabilities: ['captureLead'],
      },
      customerInfo: {
        callerLabel: 'Caller',
        locationLabel: 'Office',
        bookingUnit: 'Enquiry',
        fulfillmentMode: 'virtual',
        askCallerAddress: false,
      },
      escalationRules: {
        emergencyPolicy: 'Instruct callers facing immediate physical danger to contact local emergency services.',
        pricingPolicy: 'This is a free public information and reception desk.',
      },
      aiInstructions: {
        assistantName: 'Sarah',
        voice: 'Aoede',
        languages: ['English', 'Urdu'],
        defaultLanguage: 'English',
      },
    });
    expect(supportOnlyReport.valid).toBe(true);

    // 3) Duplicate IDs rejected + recording consent warning + feature-flagged v2.0 compiler
    const templateRaw = JSON.parse(
      readFileSync(resolve(process.cwd(), 'config/organization.template.json'), 'utf8'),
    ) as Record<string, unknown>;
    const templateReport = validateOrganizationConfig(templateRaw);
    expect(templateReport.valid).toBe(true);
    expect(templateReport.warnings.map((w) => w.code)).toContain(
      'RECORDING_ENFORCEMENT_NOT_VERIFIED',
    );
    if (!templateReport.spec) return;

    const dupReport = validateOrganizationConfig({
      ...templateRaw,
      departments: [
        ...(templateReport.spec.departments ?? []),
        templateReport.spec.departments![0]!,
      ],
    });
    expect(dupReport.valid).toBe(false);
    expect(dupReport.errors.map((e) => e.code)).toContain('DUPLICATE_ID');

    // Feature flag OFF (default) preserves v1.0 prompt without v2.0 blocks
    const defaultCompiled = compileOrganizationPrompt(templateReport.spec, {
      enableV2PromptSections: false,
    });
    expect(defaultCompiled).not.toContain('OFFERINGS CATALOG:');
    expect(defaultCompiled).not.toContain('CONFIGURED WORKFLOWS:');

    // Feature flag ON additively compiles offerings, workflows, and departments
    const v2Compiled = compileOrganizationPrompt(templateReport.spec, {
      enableV2PromptSections: true,
    });
    expect(v2Compiled).toContain('OFFERINGS CATALOG:');
    expect(v2Compiled).toContain('Enterprise Product & Solution Package');
    expect(v2Compiled).toContain('CONFIGURED WORKFLOWS:');
    expect(v2Compiled).toContain('Offering-Independent Sales & Quote Intake');
    expect(v2Compiled).toContain('DEPARTMENTS:');
  });
});

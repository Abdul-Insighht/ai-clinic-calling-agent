import { type OrganizationSpec, parseOrganizationSpec } from '../models/organization-spec.ts';

export type CapabilityStatus = 'implemented' | 'not_implemented';

export interface PlatformCapability {
  id: string;
  category:
    | 'information'
    | 'booking'
    | 'lead'
    | 'routing'
    | 'support'
    | 'commerce'
    | 'dispatch'
    | 'integration';
  status: CapabilityStatus;
  description: string;
  toolName?: string;
}

/**
 * Authoritative registry of all platform capabilities.
 * - `implemented`: wired into the live voice agent right now (existing 9 tools).
 * - `not_implemented`: recognized enterprise capabilities that require dedicated backend
 *   implementation before an organization can enable them in production.
 */
export const CAPABILITY_REGISTRY: Record<string, PlatformCapability> = {
  // --- 9 Implemented Live Capabilities ---
  getBusinessInformation: {
    id: 'getBusinessInformation',
    category: 'information',
    status: 'implemented',
    toolName: 'getBusinessInformation',
    description: 'Read verified organization profile, hours, services, and service areas.',
  },
  getAvailableAppointments: {
    id: 'getAvailableAppointments',
    category: 'booking',
    status: 'implemented',
    toolName: 'getAvailableAppointments',
    description: 'Check live PostgreSQL + Google Calendar slot availability.',
  },
  bookAppointment: {
    id: 'bookAppointment',
    category: 'booking',
    status: 'implemented',
    toolName: 'bookAppointment',
    description: 'Transactionally book an appointment with spelling gateway, Calendar sync, Gmail & WhatsApp.',
  },
  getAppointmentDetails: {
    id: 'getAppointmentDetails',
    category: 'booking',
    status: 'implemented',
    toolName: 'getAppointmentDetails',
    description: 'Look up an existing booking by BK code with caller privacy verification.',
  },
  updateAppointment: {
    id: 'updateAppointment',
    category: 'booking',
    status: 'implemented',
    toolName: 'updateAppointment',
    description: 'Update name, phone, email, address, or reason on an existing booking.',
  },
  rescheduleAppointment: {
    id: 'rescheduleAppointment',
    category: 'booking',
    status: 'implemented',
    toolName: 'rescheduleAppointment',
    description: 'Move an existing booking to a newly verified available slot.',
  },
  cancelAppointment: {
    id: 'cancelAppointment',
    category: 'booking',
    status: 'implemented',
    toolName: 'cancelAppointment',
    description: 'Cancel an existing booking and release both PostgreSQL and Google Calendar slots.',
  },
  captureLead: {
    id: 'captureLead',
    category: 'lead',
    status: 'implemented',
    toolName: 'captureLead',
    description: 'Capture qualified caller enquiry, sales interest, or callback lead in PostgreSQL.',
  },
  requestHumanTransfer: {
    id: 'requestHumanTransfer',
    category: 'routing',
    status: 'implemented',
    toolName: 'requestHumanTransfer',
    description:
      'Log a human transfer/callback request in PostgreSQL for staff follow-up (does NOT execute live SIP call transfer).',
  },

  // --- Explicitly Unavailable Future Enterprise Capabilities ---
  liveCallTransfer: {
    id: 'liveCallTransfer',
    category: 'routing',
    status: 'not_implemented',
    description: 'Execute live SIP/telephony call transfer directly to a human agent phone number.',
  },
  createSupportTicket: {
    id: 'createSupportTicket',
    category: 'support',
    status: 'not_implemented',
    description: 'Create and track structured IT/customer support tickets with SLA and ticket IDs.',
  },
  createComplaint: {
    id: 'createComplaint',
    category: 'support',
    status: 'not_implemented',
    description: 'Create formal complaint cases with resolution workflow and escalation tracking.',
  },
  createQuotation: {
    id: 'createQuotation',
    category: 'commerce',
    status: 'not_implemented',
    description: 'Generate itemized formal quotes/proposals with PDF delivery and pricing engine.',
  },
  createOrder: {
    id: 'createOrder',
    category: 'commerce',
    status: 'not_implemented',
    description: 'Place product or wholesale orders with SKU inventory verification.',
  },
  processPayment: {
    id: 'processPayment',
    category: 'commerce',
    status: 'not_implemented',
    description: 'Collect PCI-compliant card payments or deposits during a call.',
  },
  dispatchTechnician: {
    id: 'dispatchTechnician',
    category: 'dispatch',
    status: 'not_implemented',
    description: 'Real-time field technician assignment and GPS ETA dispatch.',
  },
  crmSync: {
    id: 'crmSync',
    category: 'integration',
    status: 'not_implemented',
    description: 'Bi-directional sync with external CRM/ERP systems (Salesforce, HubSpot, Zoho, SAP).',
  },
  knowledgeBaseSearch: {
    id: 'knowledgeBaseSearch',
    category: 'information',
    status: 'not_implemented',
    description: 'Semantic/RAG search across external company PDFs, catalogs, and policy documents.',
  },
  outboundCallback: {
    id: 'outboundCallback',
    category: 'routing',
    status: 'not_implemented',
    description: 'Automated outbound dialing and scheduled callback execution.',
  },
};

export function getImplementedCapabilityIds(): string[] {
  return Object.values(CAPABILITY_REGISTRY)
    .filter((c) => c.status === 'implemented')
    .map((c) => c.id);
}

export type ValidationLevel = 'schema' | 'capability' | 'configuration';

export interface ValidationIssue {
  level: ValidationLevel;
  severity: 'error' | 'warning';
  path: string;
  code: string;
  message: string;
}

export interface OrganizationValidationReport {
  valid: boolean;
  schemaValid: boolean;
  capabilityValid: boolean;
  configValid: boolean;
  schemaVersion: '1.0' | '2.0' | null;
  spec?: OrganizationSpec;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  implementedCapabilitiesUsed: string[];
  unavailableCapabilitiesRequested: string[];
}

/**
 * 3-Level Universal Organization Configuration Validator:
 * - Level 1 (schema): Zod structural & type validation (v1.0 & v2.0 backward-compatible).
 * - Level 2 (capability): Checks requested workflow, offering, and serviceRequest capabilities
 *   against CAPABILITY_REGISTRY so unimplemented features are explicitly surfaced before deployment.
 * - Level 3 (configuration): Cross-reference & operational readiness checks (departments, routing rules,
 *   transfer numbers, recording consent text, language defaults, and address requirements).
 */
export function validateOrganizationConfig(raw: unknown): OrganizationValidationReport {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  // --- Level 1: Schema Validation ---
  const parsed = parseOrganizationSpec(raw);
  if (!parsed.success) {
    for (const err of parsed.errors) {
      const [path = 'root', ...rest] = err.split(': ');
      errors.push({
        level: 'schema',
        severity: 'error',
        path,
        code: 'SCHEMA_INVALID',
        message: rest.join(': ') || err,
      });
    }
    return {
      valid: false,
      schemaValid: false,
      capabilityValid: false,
      configValid: false,
      schemaVersion: null,
      errors,
      warnings,
      implementedCapabilitiesUsed: [],
      unavailableCapabilitiesRequested: [],
    };
  }

  const spec = parsed.data;
  const implementedUsed = new Set<string>();
  const unavailableRequested = new Set<string>();

  // --- Level 2: Capability Validation ---
  const checkCapability = (capId: string, path: string, isEnabled: boolean) => {
    const entry = CAPABILITY_REGISTRY[capId];
    if (!entry) {
      errors.push({
        level: 'capability',
        severity: 'error',
        path,
        code: 'UNKNOWN_CAPABILITY',
        message: `Capability "${capId}" is not registered in CAPABILITY_REGISTRY.`,
      });
      unavailableRequested.add(capId);
      return;
    }

    if (entry.status === 'implemented') {
      implementedUsed.add(capId);
      return;
    }

    unavailableRequested.add(capId);
    if (isEnabled) {
      errors.push({
        level: 'capability',
        severity: 'error',
        path,
        code: 'CAPABILITY_NOT_IMPLEMENTED',
        message: `Capability "${capId}" is not yet implemented in the backend (${entry.description}). Disable this workflow/requirement or implement the backend capability before deploying.`,
      });
    } else {
      warnings.push({
        level: 'capability',
        severity: 'warning',
        path,
        code: 'CAPABILITY_NOT_IMPLEMENTED_DISABLED',
        message: `Disabled feature references unimplemented capability "${capId}".`,
      });
    }
  };

  for (const [idx, wf] of (spec.workflows ?? []).entries()) {
    for (const capId of wf.requiredCapabilities) {
      checkCapability(capId, `workflows[${idx}].requiredCapabilities`, wf.enabled);
    }
  }

  for (const [idx, offering] of (spec.offerings ?? []).entries()) {
    for (const capId of offering.requiredCapabilities) {
      checkCapability(capId, `offerings[${idx}].requiredCapabilities`, offering.isActive);
    }
  }

  if (spec.serviceRequests) {
    for (const capId of spec.serviceRequests.requiredCapabilities) {
      checkCapability(
        capId,
        'serviceRequests.requiredCapabilities',
        spec.serviceRequests.enabled,
      );
    }
  }

  // --- Level 3: Configuration & Cross-Reference Validation ---
  const checkDuplicateIds = (items: Array<{ id: string }> | undefined, sectionName: string) => {
    if (!items) return;
    const seen = new Set<string>();
    for (const [idx, item] of items.entries()) {
      const normalized = item.id.trim().toLowerCase();
      if (seen.has(normalized)) {
        errors.push({
          level: 'configuration',
          severity: 'error',
          path: `${sectionName}[${idx}].id`,
          code: 'DUPLICATE_ID',
          message: `Duplicate id "${item.id}" found in ${sectionName}. IDs must be unique.`,
        });
      }
      seen.add(normalized);
    }
  };

  checkDuplicateIds(spec.offerings, 'offerings');
  checkDuplicateIds(spec.workflows, 'workflows');
  checkDuplicateIds(spec.departments, 'departments');
  checkDuplicateIds(spec.routingRules, 'routingRules');

  const departmentMap = new Map((spec.departments ?? []).map((d) => [d.id, d]));
  const workflowMap = new Map((spec.workflows ?? []).map((w) => [w.id, w]));

  // 3.1 Verify defaultLanguage is present in languages
  const normalizedLangs = spec.aiInstructions.languages.map((l) => l.trim().toLowerCase());
  if (!normalizedLangs.includes(spec.aiInstructions.defaultLanguage.trim().toLowerCase())) {
    errors.push({
      level: 'configuration',
      severity: 'error',
      path: 'aiInstructions.defaultLanguage',
      code: 'DEFAULT_LANGUAGE_NOT_SUPPORTED',
      message: `defaultLanguage "${spec.aiInstructions.defaultLanguage}" must be included in aiInstructions.languages.`,
    });
  }

  // 3.2 Verify routingRules reference valid departments and have transfer phone when needed
  for (const [idx, rule] of (spec.routingRules ?? []).entries()) {
    const targetDept = departmentMap.get(rule.targetDepartmentId);
    if (!targetDept) {
      errors.push({
        level: 'configuration',
        severity: 'error',
        path: `routingRules[${idx}].targetDepartmentId`,
        code: 'UNKNOWN_DEPARTMENT_REF',
        message: `Routing rule "${rule.id}" targets unknown department "${rule.targetDepartmentId}".`,
      });
    } else if (
      rule.action === 'transfer_human' &&
      !targetDept.transferPhone?.trim() &&
      !spec.escalationRules.transferPhone?.trim()
    ) {
      warnings.push({
        level: 'configuration',
        severity: 'warning',
        path: `routingRules[${idx}]`,
        code: 'MISSING_TRANSFER_PHONE',
        message: `Routing rule "${rule.id}" uses transfer_human for department "${targetDept.name}", but neither the department nor escalationRules defines a transferPhone.`,
      });
    }
  }

  // 3.3 Verify workflows reference valid default departments
  for (const [idx, wf] of (spec.workflows ?? []).entries()) {
    if (wf.defaultDepartmentId && !departmentMap.has(wf.defaultDepartmentId)) {
      errors.push({
        level: 'configuration',
        severity: 'error',
        path: `workflows[${idx}].defaultDepartmentId`,
        code: 'UNKNOWN_DEPARTMENT_REF',
        message: `Workflow "${wf.id}" references unknown defaultDepartmentId "${wf.defaultDepartmentId}".`,
      });
    }
  }

  // 3.4 Verify offerings reference valid departments and workflows
  for (const [idx, offering] of (spec.offerings ?? []).entries()) {
    if (offering.departmentId && !departmentMap.has(offering.departmentId)) {
      errors.push({
        level: 'configuration',
        severity: 'error',
        path: `offerings[${idx}].departmentId`,
        code: 'UNKNOWN_DEPARTMENT_REF',
        message: `Offering "${offering.id}" references unknown departmentId "${offering.departmentId}".`,
      });
    }
    if (offering.workflowId && !workflowMap.has(offering.workflowId)) {
      errors.push({
        level: 'configuration',
        severity: 'error',
        path: `offerings[${idx}].workflowId`,
        code: 'UNKNOWN_WORKFLOW_REF',
        message: `Offering "${offering.id}" references unknown workflowId "${offering.workflowId}".`,
      });
    }
  }

  // 3.5 Privacy & Consent completeness + honest enforcement warning
  if (spec.privacyAndConsent?.recordingEnabled) {
    if (
      spec.privacyAndConsent.consentAnnouncementRequired &&
      !spec.privacyAndConsent.consentMessage?.trim()
    ) {
      errors.push({
        level: 'configuration',
        severity: 'error',
        path: 'privacyAndConsent.consentMessage',
        code: 'MISSING_CONSENT_MESSAGE',
        message:
          'privacyAndConsent.consentMessage is required when recordingEnabled and consentAnnouncementRequired are both true.',
      });
    }
    warnings.push({
      level: 'configuration',
      severity: 'warning',
      path: 'privacyAndConsent',
      code: 'RECORDING_ENFORCEMENT_NOT_VERIFIED',
      message:
        'Recording consent and retention policies must be enforced at the telephony/recording infrastructure layer, not solely via prompt instructions.',
    });
  }

  // 3.6 On-site address requirement consistency
  if (
    spec.customerInfo.askCallerAddress &&
    !spec.customerInfo.requiredFields.some((f) => f.toLowerCase() === 'address')
  ) {
    warnings.push({
      level: 'configuration',
      severity: 'warning',
      path: 'customerInfo.requiredFields',
      code: 'ADDRESS_FIELD_NOT_REQUIRED',
      message:
        'customerInfo.askCallerAddress is true, but "address" is not listed in customerInfo.requiredFields.',
    });
  }

  const capabilityValid = !errors.some((e) => e.level === 'capability');
  const configValid = !errors.some((e) => e.level === 'configuration');

  return {
    valid: errors.length === 0,
    schemaValid: true,
    capabilityValid,
    configValid,
    schemaVersion: spec.schemaVersion,
    spec,
    errors,
    warnings,
    implementedCapabilitiesUsed: [...implementedUsed],
    unavailableCapabilitiesRequested: [...unavailableRequested],
  };
}

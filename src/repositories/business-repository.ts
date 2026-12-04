import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Pool } from 'pg';
import { getDbPool, withTransaction } from '../db/client.ts';
import type {
  BusinessContext,
  BusinessHoursEntry,
  BusinessHoursMap,
  BusinessProfile,
  BusinessServiceItem,
  VerifiedPricingRule,
} from '../models/business.ts';
import { type OrganizationSpec, parseOrganizationSpec } from '../models/organization-spec.ts';

export interface BusinessRepository {
  getBusinessProfile(context: BusinessContext): Promise<BusinessProfile | null>;
}

const DAY_KEYS: (keyof BusinessHoursMap)[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

function buildHoursMap(entries: BusinessHoursEntry[]): BusinessHoursMap {
  const map: BusinessHoursMap = {
    monday: 'Closed',
    tuesday: 'Closed',
    wednesday: 'Closed',
    thursday: 'Closed',
    friday: 'Closed',
    saturday: 'Closed',
    sunday: 'Closed',
  };

  for (const entry of entries) {
    const key = DAY_KEYS[entry.dayOfWeek];
    if (key) {
      map[key] = entry.isClosed ? 'Closed' : entry.displayLabel;
    }
  }

  return map;
}

export class PostgresBusinessRepository implements BusinessRepository {
  private readonly pool: Pool | undefined;

  constructor(pool?: Pool) {
    this.pool = pool;
  }

  async getBusinessProfile(context: BusinessContext): Promise<BusinessProfile | null> {
    return withTransaction(async (client) => {
      const businessResult = await client.query<{
        id: string;
        name: string;
        receptionist_name: string;
        description: string;
        location: string;
        timezone: string;
        emergency_policy: string;
        pricing_policy: string;
        default_appointment_duration_minutes: number;
        google_calendar_id: string | null;
        ai_voice: string;
        ai_model: string;
        enforce_service_area?: boolean;
        ask_caller_address?: boolean;
        supported_languages?: string[] | null;
        faqs_json?: Array<{ question: string; answer: string }> | null;
        greeting_message?: string | null;
        industry?: string | null;
        custom_instructions?: string | null;
      }>(
        `
        SELECT id, name, receptionist_name, description, location, timezone,
               emergency_policy, pricing_policy, default_appointment_duration_minutes,
               google_calendar_id, ai_voice, ai_model,
               enforce_service_area, ask_caller_address, supported_languages, faqs_json,
               greeting_message, industry, custom_instructions
        FROM businesses
        WHERE id = $1
        LIMIT 1
        `,
        [context.businessId],
      );

      const row = businessResult.rows[0];
      if (!row) {
        return null;
      }

      const [hoursResult, servicesResult, areasResult, pricingResult, docsResult] = await Promise.all([
        client.query<{
          day_of_week: number;
          open_time: string | null;
          close_time: string | null;
          is_closed: boolean;
          display_label: string;
        }>(
          `
          SELECT day_of_week, open_time, close_time, is_closed, display_label
          FROM business_hours
          WHERE business_id = $1
          ORDER BY day_of_week ASC
          `,
          [context.businessId],
        ),
        client.query<{
          id: string;
          name: string;
          description: string | null;
          duration_minutes: number;
          is_active: boolean;
        }>(
          `
          SELECT id, name, description, duration_minutes, is_active
          FROM services
          WHERE business_id = $1 AND is_active = TRUE
          ORDER BY name ASC
          `,
          [context.businessId],
        ),
        client.query<{ area_name: string }>(
          `
          SELECT area_name
          FROM service_areas
          WHERE business_id = $1
          ORDER BY area_name ASC
          `,
          [context.businessId],
        ),
        client.query<{
          id: string;
          service_id: string | null;
          label: string;
          pricing_type: VerifiedPricingRule['pricingType'];
          amount_cents: number | null;
          max_amount_cents: number | null;
          currency: string;
          notes: string | null;
          is_verified: boolean;
        }>(
          `
          SELECT id, service_id, label, pricing_type, amount_cents, max_amount_cents,
                 currency, notes, is_verified
          FROM pricing_rules
          WHERE business_id = $1
          ORDER BY label ASC
          `,
          [context.businessId],
        ),
        client
          .query<{
            id: string;
            title: string;
            source_type: 'text' | 'file' | 'url';
            content: string;
            created_at: Date;
          }>(
            `
            SELECT id, title, source_type, content, created_at
            FROM aibitsol.knowledge_documents
            WHERE business_id = $1
            ORDER BY created_at DESC
            LIMIT 15
            `,
            [context.businessId],
          )
          .catch(() => ({ rows: [] })),
      ]);

      const structuredHours: BusinessHoursEntry[] = hoursResult.rows.map((item) => ({
        dayOfWeek: item.day_of_week,
        openTime: item.open_time,
        closeTime: item.close_time,
        isClosed: item.is_closed,
        displayLabel: item.display_label,
      }));

      const serviceCatalog: BusinessServiceItem[] = servicesResult.rows.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        durationMinutes: item.duration_minutes,
        isActive: item.is_active,
      }));

      const pricingRules: VerifiedPricingRule[] = pricingResult.rows.map((item) => ({
        id: item.id,
        serviceId: item.service_id,
        label: item.label,
        pricingType: item.pricing_type,
        amountCents: item.amount_cents,
        maxAmountCents: item.max_amount_cents,
        currency: item.currency,
        notes: item.notes,
        isVerified: item.is_verified,
      }));

      let organizationSpec: OrganizationSpec | undefined;
      try {
        const specResult = await client.query<{ payload: unknown }>(
          `
          SELECT payload
          FROM aibitsol.workspace_settings
          WHERE business_id = $1 AND setting_key = 'organization_spec'
          `,
          [context.businessId],
        );
        const rawSpec = specResult.rows[0]?.payload;
        if (rawSpec) {
          const parsed = parseOrganizationSpec(rawSpec);
          if (parsed.success) {
            organizationSpec = parsed.data;
          }
        }
      } catch {
        // Optional table/row; ignore if workspace_settings is not yet initialized
      }

      // Fallback to active bundled config/organization.json when DB workspace_settings has no snapshot yet
      // (Previous CareFirst Medical Clinic spec is backed up in config/org-carefirst-clinic.json)
      if (!organizationSpec) {
        try {
          const specPath = resolve(process.cwd(), 'config/organization.json');
          if (existsSync(specPath)) {
            const parsed = parseOrganizationSpec(JSON.parse(readFileSync(specPath, 'utf-8')));
            if (
              parsed.success &&
              parsed.data.organization.name.trim().toLowerCase() === row.name.trim().toLowerCase()
            ) {
              organizationSpec = parsed.data;
            }
          }
        } catch {
          // Ignore optional bundled spec fallback errors
        }
      }

      const dbLanguages = Array.isArray(row.supported_languages)
        ? row.supported_languages.map((l) => String(l).trim()).filter(Boolean)
        : [];
      const envLanguages = process.env.SUPPORTED_LANGUAGES
        ?.split(',')
        .map((l) => l.trim())
        .filter(Boolean);
      const supportedLanguages =
        dbLanguages.length > 0
          ? dbLanguages
          : organizationSpec?.aiInstructions.languages ??
            (envLanguages && envLanguages.length > 0
              ? envLanguages
              : row.timezone === 'Asia/Karachi'
                ? ['English', 'Urdu']
                : ['English']);

      const dbAreas = areasResult.rows.map((item) => item.area_name);
      const resolvedServiceAreas =
        dbAreas.length > 0
          ? dbAreas
          : organizationSpec && organizationSpec.organization.serviceAreas.length > 0
            ? organizationSpec.organization.serviceAreas
            : [];

      const faqs = Array.isArray(row.faqs_json)
        ? row.faqs_json.filter(
            (f) =>
              f &&
              typeof f.question === 'string' &&
              typeof f.answer === 'string' &&
              f.question.trim() &&
              f.answer.trim(),
          )
        : [];

      return {
        id: row.id,
        name: row.name,
        receptionistName: row.receptionist_name,
        description: row.description,
        location: row.location,
        timezone: row.timezone,
        hours: buildHoursMap(structuredHours),
        structuredHours,
        services: serviceCatalog.map((item) => item.name),
        serviceCatalog,
        serviceAreas: resolvedServiceAreas,
        pricingRules,
        emergencyPolicy: row.emergency_policy,
        pricingPolicy: row.pricing_policy,
        appointmentDurationMinutes: row.default_appointment_duration_minutes,
        googleCalendarId: row.google_calendar_id,
        aiVoice: row.ai_voice,
        aiModel: row.ai_model,
        supportedLanguages,
        ...(typeof row.enforce_service_area === 'boolean'
          ? { enforceServiceArea: row.enforce_service_area }
          : {}),
        ...(typeof row.ask_caller_address === 'boolean'
          ? { askCallerAddress: row.ask_caller_address }
          : {}),
        ...(faqs.length > 0 ? { faqs } : {}),
        ...(row.greeting_message?.trim() ? { greetingMessage: row.greeting_message.trim() } : {}),
        ...(row.industry?.trim() ? { industry: row.industry.trim() } : {}),
        ...(row.custom_instructions?.trim()
          ? { customInstructions: row.custom_instructions.trim() }
          : {}),
        ...(docsResult.rows.length > 0
          ? {
              knowledgeDocs: docsResult.rows.map((d) => ({
                id: d.id,
                title: d.title,
                sourceType: d.source_type,
                content: d.content,
                createdAt: d.created_at.toISOString(),
              })),
            }
          : {}),
        ...(organizationSpec ? { organizationSpec } : {}),
      };
    }, this.pool ?? getDbPool());
  }
}

export class InMemoryBusinessRepository implements BusinessRepository {
  private readonly records = new Map<string, BusinessProfile>();

  constructor(profiles: BusinessProfile[] = []) {
    for (const profile of profiles) {
      if (profile.id) {
        this.records.set(profile.id, profile);
      }
    }
  }

  async getBusinessProfile(context: BusinessContext): Promise<BusinessProfile | null> {
    return this.records.get(context.businessId) ?? null;
  }
}

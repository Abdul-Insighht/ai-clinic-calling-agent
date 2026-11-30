import { tool } from '@livekit/agents';
import { z } from 'zod';
import { NORTHSTAR_BUSINESS_ID } from '../db/seed.ts';
import { logger } from '../lib/logger.ts';
import { verifyCallerDetailsGateway } from '../lib/spelling-gateway.ts';
import type { BusinessContext } from '../models/business.ts';
import { createDefaultLeadService, type LeadService } from '../services/lead-service.ts';

export const captureLeadParameters = z.object({
  name: z
    .string()
    .describe('The caller name exactly as confirmed by the caller. Never use a placeholder.'),
  spelledNameLetters: z
    .string()
    .optional()
    .describe('Exact letter-by-letter spelling of the caller name if spelled by the caller.'),
  phone: z
    .string()
    .describe(
      'The caller phone number exactly as confirmed by the caller. Never use unknown or another placeholder.',
    ),
  spelledPhoneDigits: z
    .string()
    .optional()
    .describe('Exact spoken digits of the caller phone number if dictated digit-by-digit.'),
  reason: z.string().describe('A short summary of why the caller contacted the business.'),
  location: z
    .string()
    .optional()
    .describe('The caller city, ZIP code, or service location if provided.'),
  spelledLocationLetters: z
    .string()
    .optional()
    .describe('Exact letter-by-letter spelling of the location if spelled by the caller.'),
  preferredTime: z
    .string()
    .optional()
    .describe('The caller preferred appointment time if provided before lead capture.'),
});

export function createCaptureLeadTool(
  context: BusinessContext,
  leadService: LeadService = createDefaultLeadService(),
) {
  return tool({
    name: 'captureLead',

    description: `
      Save a new customer lead only after caller name, phone number, and reason
      for the call have been collected. Never send placeholder values such as
      unknown, not provided, N/A, or none.
      Pass spelledNameLetters, spelledPhoneDigits, or spelledLocationLetters verbatim whenever the caller spells any detail.
      This tool only saves lead details; it does not book an appointment or guarantee a callback.
      Never tell the caller their details were saved unless this tool returns success: true.
    `,

    parameters: captureLeadParameters,

    execute: async ({
      name,
      spelledNameLetters,
      phone,
      spelledPhoneDigits,
      reason,
      location,
      spelledLocationLetters,
      preferredTime,
    }) => {
      const gateway = verifyCallerDetailsGateway({
        customerName: name,
        spelledNameLetters,
        phone,
        spelledPhoneDigits,
        address: location,
        spelledAddressLetters: spelledLocationLetters,
      });

      if (gateway.corrections.length > 0) {
        logger.info('lead.capture.spelling_gateway_corrected', {
          businessId: context.businessId,
          corrections: gateway.corrections,
        });
      }

      return leadService.captureLead(context, {
        name: gateway.verified.customerName ?? name,
        phone: gateway.verified.phone ?? phone,
        reason,
        ...(gateway.verified.address ? { location: gateway.verified.address } : {}),
        ...(preferredTime ? { preferredTime } : {}),
      });
    },
  });
}

export const captureLead = createCaptureLeadTool({
  businessId: NORTHSTAR_BUSINESS_ID,
});

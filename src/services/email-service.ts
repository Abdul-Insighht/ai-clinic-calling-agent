import { DateTime } from 'luxon';
import type { Transporter } from 'nodemailer';
import { logger } from '../lib/logger.ts';
import type { AppointmentRecord } from '../models/appointment.ts';

export type BookingEmailPayload = {
  toEmail: string;
  businessName: string;
  businessLocation?: string;
  callerLabel?: string | undefined;
  locationLabel?: string | undefined;
  booking: AppointmentRecord;
  isUpdate?: boolean;
  isCancelled?: boolean;
  isRescheduled?: boolean;
};

let cachedTransporter: Transporter | null = null;
let cachedSmtpKey: string | null = null;

async function getSmtpTransporter(): Promise<Transporter | null> {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.replace(/\s+/g, '').trim();
  if (!user || !pass) {
    return null;
  }

  const host = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || '465');
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  const key = `${host}:${port}:${user}`;

  if (cachedTransporter && cachedSmtpKey === key) {
    return cachedTransporter;
  }

  const { default: nodemailer } = await import('nodemailer');
  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
  cachedSmtpKey = key;
  return cachedTransporter;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildConfirmationEmail(payload: BookingEmailPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const {
    booking,
    businessName,
    businessLocation,
    callerLabel = 'Patient',
    locationLabel = 'Clinic Location',
    isUpdate,
    isCancelled,
    isRescheduled,
  } = payload;
  const customerAddress = booking.address?.trim() || null;
  const displayLocation = customerAddress || businessLocation || 'Main Medical Plaza, City Center';
  const tz = booking.timezone || 'Asia/Karachi';
  const startLocal = DateTime.fromISO(booking.startsAt, { zone: 'utc' }).setZone(tz);
  const endLocal = DateTime.fromISO(booking.endsAt, { zone: 'utc' }).setZone(tz);

  const dateDisplay = startLocal.isValid
    ? startLocal.toFormat('cccc, LLLL d, yyyy')
    : booking.startsAt;
  const timeDisplay =
    startLocal.isValid && endLocal.isValid
      ? `${startLocal.toFormat('h:mm a')} – ${endLocal.toFormat('h:mm a')} (${tz})`
      : booking.startsAt;
  const shortRef = booking.bookingCode || `BK${booking.id.slice(0, 6).toUpperCase()}`;

  const subject = isCancelled
    ? `Appointment Cancelled (${shortRef}) — ${businessName}`
    : isRescheduled
      ? `Appointment Rescheduled (${shortRef}) — ${businessName}`
      : isUpdate
        ? `Updated Appointment Confirmation (${shortRef}) — ${businessName}`
        : `Appointment Confirmed (${shortRef}) — ${businessName}`;

  const heading = isCancelled
    ? 'Appointment Cancelled'
    : isRescheduled
      ? 'Appointment Rescheduled'
      : isUpdate
        ? 'Appointment Updated'
        : 'Appointment Confirmed';
  const intro = isCancelled
    ? `Hi ${booking.customerName}, your appointment (${shortRef}) with ${businessName} has been cancelled as requested:`
    : isRescheduled
      ? `Hi ${booking.customerName}, your appointment (${shortRef}) with ${businessName} has been rescheduled to a new time:`
      : isUpdate
        ? `Hi ${booking.customerName}, your appointment details with ${businessName} have been updated:`
        : `Hi ${booking.customerName}, thank you for booking with ${businessName}! Here are your confirmed appointment details:`;

  const text = [
    intro,
    '',
    `Booking ID: ${shortRef}`,
    `${callerLabel}: ${booking.customerName}`,
    `Service / Reason: ${booking.reason}`,
    `Date: ${dateDisplay}`,
    `Time: ${timeDisplay}`,
    `Phone: ${booking.phoneE164}`,
    `${locationLabel}: ${displayLocation}`,
    '',
    `Need to check, reschedule, update, or cancel? Call ${businessName} and mention Booking ID ${shortRef}.`,
  ].join('\n');

  const html = `
<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#0b1020;font-family:Inter,Segoe UI,Arial,sans-serif;color:#eef2ff;">
    <div style="max-width:560px;margin:0 auto;background:#131a2e;border:1px solid #273357;border-radius:14px;overflow:hidden;">
      <div style="padding:22px 26px;border-bottom:1px solid #273357;background:#1b2440;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#38bdf8;font-weight:700;">
          ${escapeHtml(businessName)}
        </div>
        <h2 style="margin:6px 0 0;font-size:21px;color:#eef2ff;">${heading}</h2>
      </div>
      <div style="padding:24px 26px;">
        <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#cbd5e1;">
          ${escapeHtml(intro)}
        </p>
        <table style="width:100%;border-collapse:collapse;background:#0b1020;border:1px solid #273357;border-radius:10px;">
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#94a3b8;font-size:13px;width:38%;">Booking ID</td>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#38bdf8;font-size:14px;font-weight:700;font-family:monospace;">${escapeHtml(shortRef)}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#94a3b8;font-size:13px;">${escapeHtml(callerLabel)}</td>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#eef2ff;font-size:13px;font-weight:600;">${escapeHtml(booking.customerName)}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#94a3b8;font-size:13px;">Service / Reason</td>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#eef2ff;font-size:13px;">${escapeHtml(booking.reason)}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#94a3b8;font-size:13px;">Date</td>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#eef2ff;font-size:13px;font-weight:600;">${escapeHtml(dateDisplay)}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#94a3b8;font-size:13px;">Time</td>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#22c55e;font-size:13px;font-weight:600;">${escapeHtml(timeDisplay)}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#94a3b8;font-size:13px;">Phone Number</td>
            <td style="padding:11px 14px;border-bottom:1px solid #273357;color:#eef2ff;font-size:13px;">${escapeHtml(booking.phoneE164)}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;color:#94a3b8;font-size:13px;">${escapeHtml(locationLabel)}</td>
            <td style="padding:11px 14px;color:#eef2ff;font-size:13px;">${escapeHtml(displayLocation)}</td>
          </tr>
        </table>
        <p style="margin:18px 0 0;font-size:12.5px;color:#94a3b8;">
          Need to reschedule or update your details? Just call ${escapeHtml(businessName)} and mention reference <strong>${escapeHtml(shortRef)}</strong>.
        </p>
      </div>
    </div>
  </body>
</html>
`.trim();

  return { subject, text, html };
}

async function deliverEmail(params: {
  toEmail: string;
  fromAddress: string;
  subject: string;
  text: string;
  html: string;
  eventPrefix: 'email.confirmation' | 'email.password_reset';
  logMeta: Record<string, unknown>;
}): Promise<{ sent: boolean; provider: 'resend' | 'smtp' | 'none' }> {
  const { toEmail, fromAddress, subject, text, html, eventPrefix, logMeta } = params;
  const resendApiKey = process.env.RESEND_API_KEY?.trim();

  // 1. Prefer Resend if configured (production SaaS)
  if (resendApiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [toEmail],
          subject,
          text,
          html,
        }),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`Resend HTTP ${response.status}: ${body}`);
      }
      logger.info(`${eventPrefix}.sent`, { provider: 'resend', ...logMeta });
      return { sent: true, provider: 'resend' };
    } catch (error) {
      logger.error(`${eventPrefix}.failed`, {
        provider: 'resend',
        ...logMeta,
        error,
      });
      // Fall through to SMTP if configured
    }
  }

  // 2. Fallback to Gmail / Custom SMTP (nodemailer)
  const transporter = await getSmtpTransporter();
  if (!transporter) {
    if (resendApiKey) {
      return { sent: false, provider: 'resend' };
    }
    logger.info(`${eventPrefix}.skipped_not_configured`, logMeta);
    return { sent: false, provider: 'none' };
  }

  try {
    await transporter.sendMail({
      from: fromAddress,
      to: toEmail,
      subject,
      text,
      html,
    });
    logger.info(`${eventPrefix}.sent`, { provider: 'smtp', ...logMeta });
    return { sent: true, provider: 'smtp' };
  } catch (primaryError) {
    // Cloud containers sometimes block port 465; automatically retry via port 587 STARTTLS
    const host = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASS?.replace(/\s+/g, '').trim();
    if (user && pass && (!process.env.SMTP_PORT || process.env.SMTP_PORT === '465')) {
      try {
        const { default: nodemailer } = await import('nodemailer');
        const fallbackTransporter = nodemailer.createTransport({
          host,
          port: 587,
          secure: false,
          requireTLS: true,
          auth: { user, pass },
          connectionTimeout: 8000,
          greetingTimeout: 8000,
          socketTimeout: 10000,
        });
        await fallbackTransporter.sendMail({
          from: fromAddress,
          to: toEmail,
          subject,
          text,
          html,
        });
        logger.info(`${eventPrefix}.sent`, {
          provider: 'smtp',
          port: 587,
          ...logMeta,
        });
        return { sent: true, provider: 'smtp' };
      } catch (fallbackError) {
        logger.error(`${eventPrefix}.failed`, {
          provider: 'smtp',
          ...logMeta,
          primaryError,
          fallbackError,
        });
        return { sent: false, provider: 'smtp' };
      }
    }
    logger.error(`${eventPrefix}.failed`, {
      provider: 'smtp',
      ...logMeta,
      error: primaryError,
    });
    return { sent: false, provider: 'smtp' };
  }
}

export async function sendAppointmentConfirmationEmail(
  payload: BookingEmailPayload,
): Promise<{ sent: boolean; provider: 'resend' | 'smtp' | 'none' }> {
  const toEmail = payload.toEmail.trim();
  if (!toEmail || !toEmail.includes('@')) {
    return { sent: false, provider: 'none' };
  }

  const { subject, text, html } = buildConfirmationEmail(payload);
  const rawFrom = process.env.EMAIL_FROM?.trim().replace(/^["']|["']$/g, '');
  const fromAddress =
    rawFrom ||
    (process.env.SMTP_USER ? `${payload.businessName} <${process.env.SMTP_USER.trim()}>` : 'VoxDesk AI <onboarding@resend.dev>');

  return deliverEmail({
    toEmail,
    fromAddress,
    subject,
    text,
    html,
    eventPrefix: 'email.confirmation',
    logMeta: {
      bookingId: payload.booking.id,
      isUpdate: Boolean(payload.isUpdate),
    },
  });
}

function escapeHtmlBasic(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendPasswordResetEmail(payload: {
  toEmail: string;
  resetUrl: string;
  fullName?: string;
}): Promise<{ sent: boolean; provider: 'resend' | 'smtp' | 'none' }> {
  const recipient = payload.toEmail.trim();
  if (!recipient || !recipient.includes('@')) {
    return { sent: false, provider: 'none' };
  }

  const greetingName = payload.fullName?.trim() || 'there';
  const subject = 'Reset your VoxDesk AI password';
  const text = [
    `Hi ${greetingName},`,
    '',
    'We received a request to reset your VoxDesk AI password.',
    `Open this link to set a new password (valid for 15 minutes): ${payload.resetUrl}`,
    '',
    'If you did not request this, you can safely ignore this email.',
  ].join('\n');

  const safeName = escapeHtmlBasic(greetingName);
  const safeUrl = escapeHtmlBasic(payload.resetUrl);
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0f172a;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">Reset your VoxDesk AI password</h2>
      <p style="margin: 0 0 16px; line-height: 1.5;">Hi ${safeName},</p>
      <p style="margin: 0 0 20px; line-height: 1.5;">We received a request to reset your password. Click the button below to choose a new password. This link expires in 15 minutes.</p>
      <p style="margin: 0 0 24px;">
        <a href="${safeUrl}" style="display: inline-block; background: #0284c7; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 20px; border-radius: 8px;">Set New Password</a>
      </p>
      <p style="margin: 0 0 8px; font-size: 13px; color: #475569;">If the button does not work, copy and paste this link into your browser:</p>
      <p style="margin: 0 0 20px; font-size: 12px; word-break: break-all; color: #0369a1;">${safeUrl}</p>
      <p style="margin: 0; font-size: 12px; color: #64748b;">If you did not request a password reset, you can safely ignore this email.</p>
    </div>
  `.trim();

  const rawFrom = process.env.EMAIL_FROM?.trim().replace(/^["']|["']$/g, '');
  const fromAddress =
    rawFrom ||
    (process.env.SMTP_USER
      ? `VoxDesk AI <${process.env.SMTP_USER.trim()}>`
      : 'VoxDesk AI <onboarding@resend.dev>');

  return deliverEmail({
    toEmail: recipient,
    fromAddress,
    subject,
    text,
    html,
    eventPrefix: 'email.password_reset',
    logMeta: { toEmail: recipient },
  });
}

export async function sendPasswordChangedNotificationEmail(payload: {
  toEmail: string;
  fullName?: string;
  businessName?: string;
  resetByAdmin?: boolean;
  loginUrl?: string;
}): Promise<{ sent: boolean; provider: 'resend' | 'smtp' | 'none' }> {
  const recipient = payload.toEmail.trim();
  if (!recipient || !recipient.includes('@')) {
    return { sent: false, provider: 'none' };
  }

  const greetingName = payload.fullName?.trim() || 'there';
  const orgName = payload.businessName?.trim() || 'your VoxDesk AI workspace';
  const loginUrl = payload.loginUrl?.trim() || 'https://voxdesk.abdulrehmanai.tech/';
  const actionLine = payload.resetByAdmin
    ? `An administrator has reset the password for ${orgName}.`
    : `Your password for ${orgName} has been updated.`;

  const subject = 'Your VoxDesk AI password was updated';
  const text = [
    `Hi ${greetingName},`,
    '',
    actionLine,
    `You can sign in here: ${loginUrl}`,
    '',
    'If you did not expect this change, please contact support immediately.',
  ].join('\n');

  const safeName = escapeHtmlBasic(greetingName);
  const safeAction = escapeHtmlBasic(actionLine);
  const safeLoginUrl = escapeHtmlBasic(loginUrl);
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0f172a;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">VoxDesk AI Password Updated</h2>
      <p style="margin: 0 0 16px; line-height: 1.5;">Hi ${safeName},</p>
      <p style="margin: 0 0 20px; line-height: 1.5;">${safeAction}</p>
      <p style="margin: 0 0 24px;">
        <a href="${safeLoginUrl}" style="display: inline-block; background: #0284c7; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 20px; border-radius: 8px;">Sign In to VoxDesk AI</a>
      </p>
      <p style="margin: 0; font-size: 12px; color: #64748b;">If you did not expect this change, please contact support immediately.</p>
    </div>
  `.trim();

  const rawFrom = process.env.EMAIL_FROM?.trim().replace(/^["']|["']$/g, '');
  const fromAddress =
    rawFrom ||
    (process.env.SMTP_USER
      ? `VoxDesk AI <${process.env.SMTP_USER.trim()}>`
      : 'VoxDesk AI <onboarding@resend.dev>');

  return deliverEmail({
    toEmail: recipient,
    fromAddress,
    subject,
    text,
    html,
    eventPrefix: 'email.password_reset',
    logMeta: { toEmail: recipient, notification: true },
  });
}

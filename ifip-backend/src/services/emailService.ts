import { Outbox } from '@getoutbox/sdk';
import type { Attachment } from '@getoutbox/sdk';
import { env } from '../config/env.js';
import { Cohort, type ICohort } from '../models/Cohort.js';
import type { IPartnerOrganization } from '../models/PartnerOrganization.js';
import { announcementEmailHtml, escapeAnnouncementHtml } from '../utils/announcementMessage.js';

const outbox = new Outbox({ apiKey: env.OUTBOX_API_KEY });

export const EMAIL_SENDERS = {
    DEFAULT: 'Islamic Finance Internship Program',
    ADMISSIONS: 'IFIP Team',
    ACADEMIC: 'IFIP Academic Team',
    PARTNER: 'IFIP Partner Network',
    PLACEMENT: 'IFIP Placement Office',
    SECURITY: 'IFIP Security',
    ADMIN: 'IFIP Administration',
} as const;

export async function sendMarketingEmail(to: string, subject: string, html: string, oneClickUnsubscribeUrl: string | null, idempotencyKey: string, attachments: Attachment[] = []) {
    return outbox.send({
        from: env.EMAIL_FROM, fromName: EMAIL_SENDERS.ADMISSIONS, replyTo: env.EMAIL_REPLY_TO, to, subject, html,
        ...(oneClickUnsubscribeUrl ? { headers: { 'List-Unsubscribe': `<${oneClickUnsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}),
        ...(attachments.length ? { attachments } : {}),
    }, { idempotencyKey });
}

const send = async (to: string, subject: string, html: string, senderName: string = EMAIL_SENDERS.DEFAULT, reportFailure = false, metadata?: Record<string, string>) => {
    // Transactional emails are separate from campaign preferences. Marketing messages
    // carry their own authenticated unsubscribe links and List-Unsubscribe headers.
    const unsubscribeBlock = `
    <div style="text-align:center; padding: 12px 16px 8px 16px; font-size: 10px; color: #9ca3af; font-family: 'Segoe UI', Arial, sans-serif; border-top: 1px solid #f0f0f0; margin-top: 8px;">
        You are receiving this email because you have an account or application with IFIP.
    </div>`;
    const htmlWithFooter = html + unsubscribeBlock;

    try {
        const result = await outbox.send({
            from: env.EMAIL_FROM,
            fromName: senderName,
            replyTo: env.EMAIL_REPLY_TO,
            to,
            subject,
            html: htmlWithFooter,
            ...(metadata ? { metadata } : {}),
        });
        if (!reportFailure) console.log(`[EmailService] Queued email "${subject}" to ${to} (${senderName})`);
        return result;
    } catch (err: unknown) {
        if (reportFailure) throw err;
        console.error(`[EmailService] Failed to queue email "${subject}" to ${to}:`, err instanceof Error ? err.message : err);
    }
};

export const sendTestEmail = (to: string) => send(
    to,
    'IFIP email delivery test',
    '<h1>Email test</h1><p>This message confirms that IFIP queued an email through OutboxStack.</p>',
    EMAIL_SENDERS.ADMIN,
    true,
);

export const LOGO_HEADER_URL = "https://res.cloudinary.com/dwryrfa1u/image/upload/v1783863950/logo-full-color_ngtq5n.png";

export const sendAdminMfaSetupCode = (to: string, code: string) => send(
    to,
    'Set up your IFIP admin authenticator',
    `<p>Enter <strong>${code}</strong> on the IFIP sign-in page to start authenticator setup. This code expires in 10 minutes. If you did not request it, contact IFIP support.</p>`,
    EMAIL_SENDERS.SECURITY,
    true,
);
const LOGO_WHITE_WORDMARK_URL = "https://res.cloudinary.com/dwryrfa1u/image/upload/v1783863951/logo-white-wordmark_bkpjzz.png";

// Common wrapper styles
const wrapperStyle = "background-color: #FFF9EF; padding: 40px 16px; font-family: 'Sora', 'Segoe UI', Arial, sans-serif; min-height: 100%;";
const cardStyle = "max-width: 600px; margin: 0 auto; bg-color: #FFFFFF; background-color: #FFFFFF; border: 1px solid #E7E2D8; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,6,102,0.03);";
const contentContainerStyle = "padding: 40px 32px;";

export const sendOtpEmail = async (to: string, otp: string, requestId?: string) => {
    const formattedCode = otp;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 28px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Verify Your Application</h1>
                
                <p style="font-size: 15px; color: #454652; text-align: center; line-height: 1.6; margin: 0 0 32px 0;">
                    Please enter this code to verify your email address and start your application.
                </p>
                
                <!-- OTP Digits Box -->
                <div style="background-color: #000666; border-radius: 8px; padding: 28px 16px; text-align: center; margin-bottom: 32px;">
                    <span style="font-family: Georgia, serif; font-size: 44px; font-weight: bold; color: #80D8FF; letter-spacing: 14px; text-indent: 14px; display: block; line-height: 1.2;">
                        ${formattedCode}
                    </span>
                    <div style="display: inline-flex; align-items: center; justify-content: center; margin-top: 16px; color: #80D8FF; opacity: 0.85; font-size: 11px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase;">
                        <span style="margin-right: 6px; font-size: 14px;">⏱</span> EXPIRES IN ${env.OTP_EXPIRY_MINUTES} MINUTES
                    </div>
                </div>
                
                <!-- Trust Guidance Card -->
                <div style="background-color: #FDFBF7; border-left: 4px solid #000666; padding: 20px; border-radius: 6px; border: 1px solid #E7E2D8; border-left: 4px solid #000666; margin-bottom: 32px; text-align: left;">
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                            <td style="vertical-align: top; width: 32px; font-size: 20px; color: #000666;">🛡️</td>
                            <td style="vertical-align: top;">
                                <h3 style="font-size: 13px; font-weight: bold; color: #000666; margin: 0 0 4px 0;">Secure Verification</h3>
                                <p style="font-size: 13px; color: #454652; line-height: 1.5; margin: 0;">This code ensures that your application remains private and protected within the Islamic Finance Internship Program ecosystem.</p>
                            </td>
                        </tr>
                    </table>
                </div>
                
                <!-- CTA support links -->
                <div style="text-align: center; font-size: 14px; color: #454652;">
                    <p style="margin: 0 0 8px 0;">Didn't request this code?</p>
                    <a href="tel:+2349060356610" style="color: #000666; font-weight: bold; text-decoration: underline; display: inline-flex; align-items: center; gap: 4px;">
                        Contact Support: Call +234 906 035 6610
                    </a>
                </div>
            </div>
            
            <!-- Simple Footer Banner -->
            <div style="background-color: #EDE7DE; padding: 16px; text-align: center; border-top: 1px solid #C6C5D4;">
                <p style="font-size: 11px; font-style: italic; color: #767683; margin: 0; font-weight: bold;">
                    Ethical Progress Through Professional Excellence
                </p>
            </div>
        </div>
    </div>
    `;

    return send(to, 'Verify Your Application — IFIP', html, EMAIL_SENDERS.ADMISSIONS, true,
        { kind: 'applicant_otp', ...(requestId ? { request_id: requestId } : {}) });
};

export const sendResumeLinkEmail = async (to: string, resumeToken: string, isPaid = false) => {
    const resumeUrl = `${env.CLIENT_URL}/apply?token=${resumeToken}`;

    const subject = isPaid 
        ? 'Resume Your Application (Payment Confirmed) — IFIP' 
        : 'Resume Your Application — IFIP';

    const headerTitle = isPaid
        ? 'Resume Your Application'
        : 'Resume Your Application';

    const bodyText = isPaid
        ? 'We have verified your commitment levy payment. Continue and finalize your application at any time using the link below:'
        : 'Continue your application here:';

    const infoCardHtml = isPaid
        ? `<tr>
            <td style="vertical-align: top; width: 32px; font-size: 18px; color: #006591;">ℹ️</td>
            <td style="vertical-align: top;">
                <p style="font-size: 13px; color: #454652; line-height: 1.6; margin: 0;">
                    Your payment has been successfully processed and verified. You can use this link to resume and finalize your registration at any time. Your draft progress is saved permanently.
                </p>
            </td>
           </tr>`
        : `<tr>
            <td style="vertical-align: top; width: 32px; font-size: 18px; color: #006591;">ℹ️</td>
            <td style="vertical-align: top;">
                <p style="font-size: 13px; color: #454652; line-height: 1.6; margin: 0;">
                    You can use this link to resume your registration from where you stopped at any time. Your draft progress is saved and will remain available until the cohort closes.
                </p>
            </td>
           </tr>`;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 56px; max-height: 56px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
            </div>
            
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 28px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 8px 0;">${headerTitle}</h1>
                <div style="width: 60px; height: 3px; background-color: #40BBFF; margin: 12px auto 28px auto; border-radius: 1.5px;"></div>
                
                <p style="font-size: 15px; color: #454652; text-align: center; line-height: 1.6; margin: 0 0 28px 0;">
                    ${bodyText}
                </p>
                
                <!-- Main CTA Button -->
                <div style="text-align: center; margin-bottom: 32px;">
                    <a href="${resumeUrl}" style="display: inline-block; background-color: #40BBFF; color: #FFFFFF; font-size: 12px; font-weight: bold; text-decoration: none; padding: 16px 40px; border-radius: 30px; text-transform: uppercase; letter-spacing: 1.5px; box-shadow: 0 4px 10px rgba(64,187,255,0.25);">
                        Resume Application
                    </a>
                </div>
                
                <!-- Info Summary Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-radius: 12px; padding: 24px; text-align: left; margin-bottom: 32px;">
                    <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
                        ${infoCardHtml}
                    </table>
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                            <td style="vertical-align: top; width: 32px; font-size: 18px; color: #10B981;">🛡️</td>
                            <td style="vertical-align: top;">
                                <p style="font-size: 13px; color: #454652; line-height: 1.6; margin: 0; font-style: italic;">
                                    The Islamic Finance Internship Program ensures your data remains secure and private.
                                </p>
                            </td>
                        </tr>
                    </table>
                </div>
                
                <!-- Support section -->
                <div style="text-align: center; font-size: 13px; color: #767683; border-top: 1px solid #E7E2D8; pt-8; padding-top: 24px;">
                    <p style="margin: 0 0 16px 0; line-height: 1.5;">Need assistance? Our support team is here to guide you through the ethical finance journey.</p>
                    <table align="center" style="margin: 0 auto; border-collapse: collapse; font-weight: bold; font-size: 13px;">
                        <tr>
                            <td style="padding: 0 12px; vertical-align: middle;">
                                <a href="${env.CLIENT_URL}/help" style="color: #000666; text-decoration: none;">
                                    💬&nbsp;Help Center
                                </a>
                            </td>
                            <td style="padding: 0 12px; color: #E7E2D8; vertical-align: middle;">&bull;</td>
                            <td style="padding: 0 12px; vertical-align: middle;">
                                <a href="mailto:ifip.program@gmail.com" style="color: #000666; text-decoration: none;">
                                    ✉️&nbsp;Contact Us
                                </a>
                            </td>
                        </tr>
                    </table>
                </div>
            </div>
            
            <!-- Bottom Footer Block -->
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0; text-align: center;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0 0 16px 0;">
                    © 2026 Islamic Finance Internship Program. All rights reserved.
                </p>
                <div style="font-size: 11px; font-weight: bold; margin-bottom: 20px;">
                    <a href="#" style="color: #454652; text-decoration: none; margin: 0 8px;">Terms of Service</a> &bull;
                    <a href="#" style="color: #454652; text-decoration: none; margin: 0 8px;">Privacy Policy</a> &bull;
                    <a href="#" style="color: #454652; text-decoration: none; margin: 0 8px;">Ethical Guidelines</a>
                </div>
                <div style="font-size: 18px; color: #767683; display: inline-flex; gap: 16px; opacity: 0.65;">
                    🌐 &nbsp; 🎓 &nbsp; 🌍
                </div>
            </div>
        </div>
    </div>
    `;

    await send(to, subject, html, EMAIL_SENDERS.ADMISSIONS);
};

export const sendPaymentSuccessEmail = async (to: string, resumeToken: string, country = 'Nigeria') => {
    const resumeUrl = `${env.CLIENT_URL}/apply?token=${resumeToken}`;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 56px; max-height: 56px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 96px; height: 3px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 1.5px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <!-- Green Success Check -->
                <div style="width: 56px; height: 56px; background-color: rgba(16,185,129,0.1); border: 1.5px solid #10B981; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 24px auto; color: #10B981; font-size: 24px; font-weight: bold; line-height: 56px; text-align: center;">
                    ✓
                </div>
                
                <h1 style="font-family: Georgia, serif; font-size: 28px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 12px 0;">Payment Confirmed</h1>
                <p style="font-size: 13px; color: #10B981; font-weight: bold; text-align: center; text-transform: uppercase; letter-spacing: 1px; margin: 0 0 24px 0;">Commitment Levy Received</p>
                
                <div style="max-width: 440px; margin: 0 auto; text-align: center; font-size: 15px; color: #454652; line-height: 1.6;">
                    <p style="margin: 0 0 16px 0;">Your commitment levy payment has been successfully verified.</p>
                    <p style="margin: 0 0 32px 0;">
                        To secure your seat in the upcoming cohort, please complete the remaining sections of your application: Academic Background, Program Interests & Skills, and your Statement of Motivation.
                    </p>
                </div>
                
                <!-- Action section -->
                <div style="text-align: center; margin-bottom: 24px;">
                    <p style="font-size: 13px; color: #454652; font-weight: bold; margin: 0 0 16px 0; text-transform: uppercase; letter-spacing: 0.5px;">Next step: Finalize your profile</p>
                    <a href="${resumeUrl}" style="display: inline-block; background-color: #000666; color: #FFFFFF; font-size: 12px; font-weight: bold; text-decoration: none; padding: 16px 40px; border-radius: 30px; text-transform: uppercase; letter-spacing: 1.5px; box-shadow: 0 4px 12px rgba(0,6,102,0.25);">
                        Complete Application
                    </a>
                </div>
                
                <p style="font-size: 13px; color: #767683; text-align: center; margin: 0 0 32px 0; line-height: 1.5;">
                    Your draft is saved automatically at each step. You can pause and return at any time before the cohort cap is reached.
                </p>
                
                <!-- Support Callout -->
                <div style="background-color: #FDFBF7; border-left: 4px solid #000666; padding: 16px 20px; border-radius: 6px; border: 1px solid #E7E2D8; border-left: 4px solid #000666; margin-bottom: 32px; text-align: left;">
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                            <td style="vertical-align: top; width: 28px; font-size: 16px; color: #000666;">ℹ️</td>
                            <td style="vertical-align: top;">
                                <p style="font-size: 13px; color: #454652; line-height: 1.5; margin: 0;">Need help completing your application? Reply directly to this email or contact support at <a href="mailto:ifip.program@gmail.com" style="color: #000666; font-weight: bold;">ifip.program@gmail.com</a>.</p>
                            </td>
                        </tr>
                    </table>
                </div>
            </div>
            
            <!-- Dark Navy Footer -->
            <div style="background-color: #000666; padding: 40px 24px; text-align: center; color: #FFFFFF;">
                <div style="margin-bottom: 16px; text-align: center;">
                    <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 32px; max-height: 32px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                </div>
                <div style="font-size: 11px; font-weight: bold; margin-bottom: 24px;">
                    <a href="#" style="color: #80D8FF; text-decoration: none; margin: 0 8px;">Terms of Service</a> &bull;
                    <a href="#" style="color: #80D8FF; text-decoration: none; margin: 0 8px;">Privacy Policy</a> &bull;
                    <a href="#" style="color: #80D8FF; text-decoration: none; margin: 0 8px;">Ethical Guidelines</a>
                </div>
                <p style="font-size: 10px; color: #80D8FF; opacity: 0.7; max-width: 360px; margin: 0 auto; line-height: 1.6;">
                    © 2026 Islamic Finance Internship Program. All rights reserved. This email was sent to you as part of your application to the IFIP.
                </p>
            </div>
        </div>
    </div>
    `;

    await send(to, 'Payment Confirmed — Complete Your IFIP Application', html, EMAIL_SENDERS.ADMISSIONS);
};

export const sendSetPasswordEmail = async (to: string, setPasswordToken: string, country = 'Nigeria', reportFailure = false) => {
    const setPasswordUrl = `${env.CLIENT_URL}/set-password?token=${setPasswordToken}`;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 56px; max-height: 56px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 96px; height: 3px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 1.5px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <!-- Green Success Check -->
                <div style="width: 56px; height: 56px; background-color: rgba(16,185,129,0.1); border: 1.5px solid #10B981; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 24px auto; color: #10B981; font-size: 24px; font-weight: bold; line-height: 56px; text-align: center;">
                    ✓
                </div>
                
                <h1 style="font-family: Georgia, serif; font-size: 28px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 24px 0;">Application Submitted</h1>
                
                <div style="max-width: 440px; margin: 0 auto; text-align: center; font-size: 15px; color: #454652; line-height: 1.6;">
                    <p style="margin: 0 0 16px 0;">Thank you for submitting your application to the Islamic Finance Internship Program.</p>
                    <p style="margin: 0 0 32px 0;">
                        Your application has been received successfully and is under review. To access your candidate workspace and monitor your application status, please finalize your account security by setting a password.
                    </p>
                </div>
                
                <!-- Action section -->
                <div style="text-align: center; margin-bottom: 24px;">
                    <p style="font-size: 13px; color: #454652; font-weight: bold; margin: 0 0 16px 0; text-transform: uppercase; letter-spacing: 0.5px;">Next step: Finalize your account security</p>
                    <a href="${setPasswordUrl}" style="display: inline-block; background-color: #FF9800; color: #FFFFFF; font-size: 12px; font-weight: bold; text-decoration: none; padding: 16px 40px; border-radius: 30px; text-transform: uppercase; letter-spacing: 1.5px; box-shadow: 0 4px 12px rgba(255,152,0,0.35);">
                        Set Your Password
                    </a>
                </div>
                
                <p style="font-size: 13px; color: #767683; text-align: center; margin: 32px 0 0 0; line-height: 1.5;">
                    If you did not request this, please contact our support team immediately.
                </p>
            </div>
            
            <!-- Dark Navy Footer -->
            <div style="background-color: #000666; padding: 40px 24px; text-align: center; color: #FFFFFF;">
                <div style="margin-bottom: 16px; text-align: center;">
                    <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 32px; max-height: 32px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                </div>
                <div style="font-size: 11px; font-weight: bold; margin-bottom: 24px;">
                    <a href="#" style="color: #80D8FF; text-decoration: none; margin: 0 8px;">Terms of Service</a> &bull;
                    <a href="#" style="color: #80D8FF; text-decoration: none; margin: 0 8px;">Privacy Policy</a> &bull;
                    <a href="#" style="color: #80D8FF; text-decoration: none; margin: 0 8px;">Ethical Guidelines</a>
                </div>
                <p style="font-size: 10px; color: #80D8FF; opacity: 0.7; max-width: 360px; margin: 0 auto; line-height: 1.6;">
                    © 2026 Islamic Finance Internship Program. All rights reserved. This email was sent to you as part of your application to the IFIP.
                </p>
            </div>
        </div>
    </div>
    `;

    await send(to, 'Application Submitted — Set Your Password — IFIP', html, EMAIL_SENDERS.ADMISSIONS, reportFailure);
};

export const sendPasswordResetEmail = async (to: string, resetToken: string) => {
    const resetUrl = `${env.CLIENT_URL}/reset-password?token=${resetToken}`;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 56px; max-height: 56px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
            </div>
            
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 28px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 8px 0;">Reset Your Password</h1>
                <div style="width: 60px; height: 3px; background-color: #40BBFF; margin: 12px auto 28px auto; border-radius: 1.5px;"></div>
                
                <p style="font-size: 15px; color: #454652; text-align: center; line-height: 1.6; margin: 0 0 28px 0;">
                    You requested a password reset. Click the link below to set a new password:
                </p>
                
                <!-- Main CTA Button -->
                <div style="text-align: center; margin-bottom: 32px;">
                    <a href="${resetUrl}" style="display: inline-block; background-color: #40BBFF; color: #FFFFFF; font-size: 12px; font-weight: bold; text-decoration: none; padding: 16px 40px; border-radius: 30px; text-transform: uppercase; letter-spacing: 1.5px; box-shadow: 0 4px 10px rgba(64,187,255,0.25);">
                        Reset Password
                    </a>
                </div>
                
                <!-- Info Summary Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-radius: 12px; padding: 24px; text-align: left; margin-bottom: 32px;">
                    <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
                        <tr>
                            <td style="vertical-align: top; width: 32px; font-size: 18px; color: #006591;">ℹ️</td>
                            <td style="vertical-align: top;">
                                <p style="font-size: 13px; color: #454652; line-height: 1.6; margin: 0;">
                                    This link is valid for 1 hour. If you did not request this password reset, you can safely ignore this email — your password will remain unchanged.
                                </p>
                            </td>
                        </tr>
                    </table>
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                            <td style="vertical-align: top; width: 32px; font-size: 18px; color: #10B981;">🛡️</td>
                            <td style="vertical-align: top;">
                                <p style="font-size: 13px; color: #454652; line-height: 1.6; margin: 0; font-style: italic;">
                                    The Islamic Finance Internship Program ensures your data remains secure and private.
                                </p>
                            </td>
                        </tr>
                    </table>
                </div>
                
                <!-- Support section -->
                <div style="text-align: center; font-size: 13px; color: #767683; border-top: 1px solid #E7E2D8; pt-8; padding-top: 24px;">
                    <p style="margin: 0 0 16px 0; line-height: 1.5;">Need assistance? Our support team is here to guide you through the ethical finance journey.</p>
                    <table align="center" style="margin: 0 auto; border-collapse: collapse; font-weight: bold; font-size: 13px;">
                        <tr>
                            <td style="padding: 0 12px; vertical-align: middle;">
                                <a href="${env.CLIENT_URL}" style="color: #000666; text-decoration: none;">
                                    💬&nbsp;Help Center
                                </a>
                            </td>
                            <td style="padding: 0 12px; color: #E7E2D8; vertical-align: middle;">&bull;</td>
                            <td style="padding: 0 12px; vertical-align: middle;">
                                <a href="mailto:ifip.program@gmail.com" style="color: #000666; text-decoration: none;">
                                    ✉️&nbsp;Contact Us
                                </a>
                            </td>
                        </tr>
                    </table>
                </div>
            </div>
            
            <!-- Bottom Footer Block -->
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0; text-align: center;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0 0 16px 0;">
                    © 2026 Islamic Finance Internship Program. All rights reserved.
                </p>
                <div style="font-size: 11px; font-weight: bold; margin-bottom: 20px;">
                    <a href="#" style="color: #454652; text-decoration: none; margin: 0 8px;">Terms of Service</a> &bull;
                    <a href="#" style="color: #454652; text-decoration: none; margin: 0 8px;">Privacy Policy</a> &bull;
                    <a href="#" style="color: #454652; text-decoration: none; margin: 0 8px;">Ethical Guidelines</a>
                </div>
                <div style="font-size: 18px; color: #767683; display: inline-flex; gap: 16px; opacity: 0.65;">
                    🌐 &nbsp; 🎓 &nbsp; 🌍
                </div>
            </div>
        </div>
    </div>
    `;

    await send(to, 'Reset Your Password — IFIP', html, EMAIL_SENDERS.SECURITY);
};

// ─── Partner Application Emails ──────────────────────────────────────────────

export const sendPartnerApplicationReceived = async (to: string, companyName: string, contactPerson: string, hasOpenings?: boolean, openings?: any[]) => {
    let openingsHtml = '';
    if (hasOpenings && Array.isArray(openings) && openings.length > 0) {
        openingsHtml = `
        <div style="margin: 24px 0;">
            <h3 style="font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 12px 0;">Submitted Job Openings:</h3>
            <table style="width: 100%; border-collapse: collapse; font-size: 13px; text-align: left; border: 1px solid #E7E2D8; border-radius: 6px; overflow: hidden;">
                <thead>
                    <tr style="background-color: #FDFBF7; border-bottom: 1px solid #E7E2D8;">
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold;">Role</th>
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold;">Mode</th>
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold;">Location</th>
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold; text-align: center;">Slots</th>
                    </tr>
                </thead>
                <tbody>
                    ${openings.map(op => `
                        <tr style="border-bottom: 1px solid #E7E2D8;">
                            <td style="padding: 10px 12px; color: #454652; font-weight: 600;">${op.role}</td>
                            <td style="padding: 10px 12px; color: #454652;">${op.mode}</td>
                            <td style="padding: 10px 12px; color: #767683;">${op.location || '—'}</td>
                            <td style="padding: 10px 12px; color: #000666; font-weight: bold; text-align: center;">${op.count}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
        `;
    }

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Partnership Application Received</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${contactPerson}</strong>,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Thank you for submitting a partnership application for <strong>${companyName}</strong>. We have received your application, and our team will review the details provided.
                </p>
                
                ${openingsHtml}

                <div style="background-color: #F0F4FF; border-left: 4px solid #000666; border-radius: 4px; padding: 16px 20px; margin: 0 0 24px 0;">
                    <p style="font-size: 14px; color: #000666; margin: 0; font-weight: 600;">What happens next?</p>
                    <p style="font-size: 14px; color: #454652; margin: 8px 0 0 0; line-height: 1.6;">Our team will review your application and reach out to you with a decision. This typically takes 3–5 business days.</p>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0 0 8px 0;">For enquiries, reach out to us at <a href="mailto:ifip.program@gmail.com" style="color: #000666;">ifip.program@gmail.com</a>.</p>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, 'Partnership Application Received — IFIP', html, EMAIL_SENDERS.PARTNER);
};

export const sendPartnerApplicationApproved = async (to: string, companyName: string, contactPerson: string) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">🎉 Welcome to IFIP's Partner Network!</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${contactPerson}</strong>,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    We are delighted to inform you that <strong>${companyName}</strong>'s partnership application has been <strong style="color: #16a34a;">approved</strong>. Your organization is now an active partner in the Islamic Finance Internship Preparatory &amp; Placement Program.
                </p>
                <div style="background-color: #F0FFF4; border-left: 4px solid #16a34a; border-radius: 4px; padding: 16px 20px; margin: 0 0 24px 0;">
                    <p style="font-size: 14px; color: #15803d; margin: 0; font-weight: 600;">What this means for you</p>
                    <p style="font-size: 14px; color: #454652; margin: 8px 0 0 0; line-height: 1.6;">Your organization will be listed on our platform and considered for intern placement matching once participants complete their training. Our team will reach out to coordinate next steps.</p>
                </div>
                <p style="font-size: 14px; color: #767683; line-height: 1.6; margin: 0;">
                    We look forward to building a rewarding partnership with you.
                </p>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, 'Partnership Application Approved — IFIP', html, EMAIL_SENDERS.PARTNER);
};

export const sendPartnerApplicationDeclined = async (to: string, companyName: string, contactPerson: string, reason?: string) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Partnership Application Update</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${contactPerson}</strong>,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Thank you for your interest in partnering with IFIP. After careful review, we are unable to approve the application for <strong>${companyName}</strong> at this time.
                </p>
                ${reason ? `
                <div style="background-color: #FFF7ED; border-left: 4px solid #ea580c; border-radius: 4px; padding: 16px 20px; margin: 0 0 24px 0;">
                    <p style="font-size: 14px; color: #c2410c; margin: 0; font-weight: 600;">Reason provided by our team:</p>
                    <p style="font-size: 14px; color: #454652; margin: 8px 0 0 0; line-height: 1.6;">${reason}</p>
                </div>` : ''}
                <p style="font-size: 14px; color: #767683; line-height: 1.6; margin: 0;">
                    We appreciate your time and effort, and we wish your organization continued success.
                </p>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0 0 8px 0;">For enquiries, reach out to us at <a href="mailto:ifip.program@gmail.com" style="color: #000666;">ifip.program@gmail.com</a>.</p>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, 'Partnership Application Update — IFIP', html, EMAIL_SENDERS.PARTNER);
};

export const sendWaitlistEmail = async (to: string, cohortName: string) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Waitlist Confirmation</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Hello,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    We have successfully received your request to join the waitlist for <strong>${cohortName}</strong>. 
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    When registration capacity opens up or details for the next intake are finalized, you will be the first to know.
                </p>
                <p style="font-size: 14px; color: #767683; line-height: 1.6; margin: 0;">
                    Thank you for your interest in our program.
                </p>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, 'Waitlist Registered Confirmation — IFIP', html, EMAIL_SENDERS.ADMISSIONS);
};

export const sendCohortAvailabilityEmail = async (
    to: string,
    name: string,
    registrationStart: Date,
    registrationEnd: Date,
    trainingStart?: Date | null,
) => {
    const safeName = name.replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]!);
    const format = (date: Date) => date.toLocaleDateString('en-NG', { dateStyle: 'long', timeZone: 'Africa/Lagos' });
    const html = `<div style="${contentContainerStyle}"><h1>Registration dates for ${safeName}</h1>
        <p>You’re receiving this because you joined the IFIP waitlist.</p>
        <p>Registration is scheduled from ${format(registrationStart)} to ${format(registrationEnd)}. Seats are limited.</p>
        <p>${trainingStart ? `Training is scheduled to start on ${format(trainingStart)}.` : 'The training start date will be announced later.'}</p>
        <p><a href="${env.CLIENT_URL}/apply">Check registration availability</a></p></div>`;
    await send(to, `Registration dates for ${name} | IFIP`, html, EMAIL_SENDERS.ADMISSIONS, true);
};

export const sendAdminCohortCreatedEmail = async (
    to: string,
    { name, registrationStartDate, registrationEndDate, startDate }: Pick<ICohort, 'name' | 'registrationStartDate' | 'registrationEndDate' | 'startDate'>,
) => {
    const safeName = name.replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]!);
    const format = (date: Date) => date.toLocaleDateString('en-NG', { dateStyle: 'long', timeZone: 'Africa/Lagos' });
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle} border: 1px solid #e5e7eb;">
            <div style="padding: 24px 24px 0;">
                <img src="${LOGO_HEADER_URL}" alt="IFIP" width="144" style="display: block; height: auto; max-width: 100%;">
            </div>
            <div style="padding: 24px;">
                <p style="margin: 0 0 8px; color: #475569; font-size: 14px; font-weight: bold;">New cohort created</p>
                <h1 style="margin: 0 0 20px; color: #000666; font-family: Georgia, serif; font-size: 28px; line-height: 1.25; overflow-wrap: anywhere;">${safeName}</h1>
                <table style="width: 100%; border-collapse: collapse; background-color: #f5f7fc; color: #1e293b; font-size: 14px;">
                    <tr>
                        <th scope="row" style="width: 50%; padding: 12px; text-align: left; border-bottom: 1px solid #dbe3ef;">Registration opens</th>
                        <td style="padding: 12px; border-bottom: 1px solid #dbe3ef;">${format(registrationStartDate)}</td>
                    </tr>
                    <tr>
                        <th scope="row" style="padding: 12px; text-align: left; border-bottom: 1px solid #dbe3ef;">Registration closes</th>
                        <td style="padding: 12px; border-bottom: 1px solid #dbe3ef;">${format(registrationEndDate)}</td>
                    </tr>
                    <tr>
                        <th scope="row" style="padding: 12px; text-align: left;">Training starts</th>
                        <td style="padding: 12px;">${startDate ? format(startDate) : 'To be scheduled'}</td>
                    </tr>
                </table>
                <p style="margin: 24px 0 0;">
                    <a href="${env.CLIENT_URL}/admin" style="display: inline-block; padding: 12px 20px; border-radius: 6px; background-color: #000666; color: #ffffff; font-size: 14px; font-weight: bold; text-decoration: none;">View cohorts in Admin</a>
                </p>
            </div>
        </div>
    </div>`;
    await send(to, `New cohort created: ${name} | IFIP`, html, EMAIL_SENDERS.ADMIN, true);
};

export const sendCohortWelcomeEmail = async (to: string, fullName: string, cohortName: string, kickoffDate?: Date | null) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Welcome to ${cohortName}!</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${fullName}</strong>,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    We are thrilled to welcome you to <strong>${cohortName}</strong> of the Islamic Finance Internship Program. Your training dashboard has been fully unlocked.
                </p>
                <div style="background-color: #F0FFF4; border-left: 4px solid #16a34a; border-radius: 4px; padding: 16px 20px; margin: 0 0 24px 0;">
                    <p style="font-size: 14px; color: #15803d; margin: 0; font-weight: 600;">Program Details</p>
                    <p style="font-size: 14px; color: #454652; margin: 8px 0 0 0; line-height: 1.6;">
                        <strong>Kickoff Date:</strong> ${kickoffDate ? new Date(kickoffDate).toLocaleDateString() : 'To be announced'}<br/>
                        <strong>Workspace:</strong> <a href="${env.CLIENT_URL}/dashboard" style="color: #000666; font-weight: bold; text-decoration: underline;">Access Dashboard</a>
                    </p>
                </div>
                <p style="font-size: 14px; color: #767683; line-height: 1.6; margin: 0;">
                    We look forward to seeing you excel in the course!
                </p>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, `Welcome to ${cohortName} — IFIP`, html, EMAIL_SENDERS.ADMISSIONS);
};

export const sendAssessmentGradedEmail = async (to: string, fullName: string, assessmentTitle: string, score: number, passed: boolean, attemptsRemaining: number) => {
    const statusText = passed ? 'Passed' : 'Failed';
    const statusColor = passed ? '#16a34a' : '#dc2626';
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Assessment Results Released</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${fullName}</strong>,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Your assessment submission for <strong>${assessmentTitle}</strong> has been graded.
                </p>
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
                    <p style="font-size: 14px; margin: 0; line-height: 1.6;">
                        <strong>Score:</strong> ${score}%<br/>
                        <strong>Status:</strong> <span style="color: ${statusColor}; font-weight: bold;">${statusText}</span><br/>
                        ${!passed ? `<strong>Attempts Remaining:</strong> ${attemptsRemaining}` : ''}
                    </p>
                </div>
                <p style="font-size: 14px; color: #767683; line-height: 1.6; margin: 0;">
                    Visit your dashboard to view detailed feedback or retake where applicable.
                </p>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, `Assessment Graded: ${assessmentTitle} — IFIP`, html, EMAIL_SENDERS.ACADEMIC);
};

export const sendPlacementMatchedEmail = async (to: string, fullName: string, partnerName: string, area: string, onboardingNotes?: string) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Internship Placement Matched!</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${fullName}</strong>,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    We are pleased to inform you that you have been matched with <strong>${partnerName}</strong> for your internship placement.
                </p>
                <div style="background-color: #F0F4FF; border-left: 4px solid #000666; border-radius: 4px; padding: 16px 20px; margin: 0 0 24px 0;">
                    <p style="font-size: 14px; color: #000666; margin: 0; font-weight: 600;">Match details</p>
                    <p style="font-size: 14px; color: #454652; margin: 8px 0 0 0; line-height: 1.6;">
                        <strong>Organization:</strong> ${partnerName}<br/>
                        <strong>Area of Interest:</strong> ${area || 'Ethical Finance'}
                    </p>
                </div>
                ${onboardingNotes ? `
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                    <h4 style="font-size: 12px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Onboarding / Interview Notes:</h4>
                    <p style="font-size: 13px; color: #454652; margin: 0; font-style: italic;">"${onboardingNotes}"</p>
                </div>` : ''}
                <p style="font-size: 14px; color: #767683; line-height: 1.6; margin: 0;">
                    Please check your dashboard placements tab for further guidelines and next steps.
                </p>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, `Placement Match: ${partnerName} — IFIP`, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendPasswordChangedAlert = async (to: string, email: string) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #dc2626; text-align: center; margin: 0 0 16px 0;">Security Alert: Password Changed</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Hello,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    This email is to notify you that the password for your IFIP account associated with <strong>${email}</strong> has been changed.
                </p>
                <div style="background-color: #FFF7ED; border-left: 4px solid #ea580c; border-radius: 4px; padding: 16px 20px; margin: 0 0 24px 0;">
                    <p style="font-size: 13px; color: #c2410c; margin: 0; line-height: 1.6;">
                        If you performed this action, no further steps are required. If you did not make this change, please reset your password immediately or contact administration.
                    </p>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, 'Security Alert: Password Changed — IFIP', html, EMAIL_SENDERS.SECURITY);
};

export const sendAdminEnrollmentDigest = async (to: string, newStudentCount: number) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Daily Enrollment Digest</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Hello Administrator,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    This is your enrollment notification checklist. There are <strong>${newStudentCount}</strong> newly submitted, paid applications awaiting cohort assignments.
                </p>
                <div style="text-align: center; margin-bottom: 24px;">
                    <a href="${env.CLIENT_URL}/admin/applications" style="display: inline-block; background-color: #000666; color: #FFFFFF; font-size: 12px; font-weight: bold; text-decoration: none; padding: 14px 30px; border-radius: 4px; text-transform: uppercase; letter-spacing: 1px;">
                        Open Admissions Queue
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, 'Admin Notice: New Enrollments Logged — IFIP', html, EMAIL_SENDERS.ADMIN);
};

export const sendAdminTransferProofSubmittedEmail = (to: string, reference: string) => send(
    to,
    'Bank transfer proof submitted — IFIP',
    `<div style="${wrapperStyle}"><div style="${cardStyle}"><div style="${contentContainerStyle}">
        <h1 style="font-family: Georgia, serif; color: #000666;">Bank transfer proof submitted</h1>
        <p>Payment proof for IFIP reference <strong>${escapeAnnouncementHtml(reference)}</strong> is ready for review.</p>
        <p>Open Admin → Payments → Bank transfers. Confirm the settled bank credit before approving the payment.</p>
        <p><a href="${env.CLIENT_URL}/admin/payments">Open Payments</a></p>
    </div></div></div>`,
    EMAIL_SENDERS.ADMIN,
    true,
);

export const renderCustomBroadcastEmail = (title: string, message: string) => {
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Announcement: ${escapeAnnouncementHtml(title)}</h1>
                <div style="font-size: 15px; color: #454652; line-height: 1.7; margin: 24px 0;">
                    ${announcementEmailHtml(message)}
                </div>
                <p style="font-size: 13px; color: #767683; text-align: center; margin: 32px 0 0 0; border-top: 1px solid #E7E2D8; padding-top: 16px;">
                    Please check your dashboard notifications panel for other details.
                </p>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    return html;
};

export const sendCustomBroadcastEmail = async (to: string, title: string, message: string) => {
    await send(to, `Announcement: ${title} — IFIP`, renderCustomBroadcastEmail(title, message), EMAIL_SENDERS.ADMIN);
};

export const sendAdminInvitationEmail = async (to: string, name: string, role: string, title: string, token: string) => {
    const setupUrl = `${env.CLIENT_URL}/set-password?token=${token}`;
    const roleLabel = role === 'superadmin' ? 'Super Administrator' : 'System Administrator';

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">You've Been Invited</h1>
                
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 16px 0;">
                    Hello ${name},
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    You have been invited to join the Islamic Finance Internship Preparatory & Placement Program (IFIP) administrative panel. 
                </p>

                <!-- Invitation details box -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-radius: 8px; padding: 20px; margin-bottom: 28px;">
                    <table style="width: 100%; border-collapse: collapse; font-size: 14px; text-align: left;">
                        <tr>
                            <td style="padding: 4px 0; color: #767683; font-weight: bold; width: 120px;">System Role:</td>
                            <td style="padding: 4px 0; color: #000666; font-weight: bold;">${roleLabel}</td>
                        </tr>
                        <tr>
                            <td style="padding: 4px 0; color: #767683; font-weight: bold;">Startup Position:</td>
                            <td style="padding: 4px 0; color: #000666; font-weight: bold;">${title}</td>
                        </tr>
                    </table>
                </div>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 28px 0;">
                    Please click the button below to set up your password and activate your administrative access:
                </p>
                
                <div style="text-align: center; margin-bottom: 32px;">
                    <a href="${setupUrl}" style="display: inline-block; background-color: #000666; color: #FFFFFF; font-size: 12px; font-weight: bold; text-decoration: none; padding: 14px 30px; border-radius: 4px; text-transform: uppercase; letter-spacing: 1px;">
                        Set Up Password & Login
                    </a>
                </div>

                <p style="font-size: 12px; color: #767683; line-height: 1.5; margin: 0;">
                    If the button above does not work, copy and paste this URL into your web browser:<br/>
                    <a href="${setupUrl}" style="color: #000666; text-decoration: underline; word-break: break-all;">${setupUrl}</a>
                </p>
            </div>
            
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, 'Invitation to join IFIP Admin Panel', html, EMAIL_SENDERS.ADMIN);
};

export const sendAdminPartnerApplicationReceived = async (to: string, companyName: string, contactPerson: string, contactEmail: string, hasOpenings?: boolean, openings?: any[]) => {
    let openingsHtml = '';
    if (hasOpenings && Array.isArray(openings) && openings.length > 0) {
        openingsHtml = `
        <div style="margin: 24px 0;">
            <h3 style="font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 12px 0;">Submitted Job Openings:</h3>
            <table style="width: 100%; border-collapse: collapse; font-size: 13px; text-align: left; border: 1px solid #E7E2D8; border-radius: 6px; overflow: hidden;">
                <thead>
                    <tr style="background-color: #FDFBF7; border-bottom: 1px solid #E7E2D8;">
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold;">Role</th>
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold;">Mode</th>
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold;">Location</th>
                        <th style="padding: 10px 12px; color: #000666; font-weight: bold; text-align: center;">Slots</th>
                    </tr>
                </thead>
                <tbody>
                    ${openings.map(op => `
                        <tr style="border-bottom: 1px solid #E7E2D8;">
                            <td style="padding: 10px 12px; color: #454652; font-weight: 600;">${op.role}</td>
                            <td style="padding: 10px 12px; color: #454652;">${op.mode}</td>
                            <td style="padding: 10px 12px; color: #767683;">${op.location || '—'}</td>
                            <td style="padding: 10px 12px; color: #000666; font-weight: bold; text-align: center;">${op.count}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
        `;
    }

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">New Partner Application</h1>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Hello Administrator,
                </p>
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    A new partnership application has been submitted by <strong>${companyName}</strong>.
                </p>
                
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-radius: 8px; padding: 20px; margin-bottom: 28px;">
                    <table style="width: 100%; border-collapse: collapse; font-size: 14px; text-align: left;">
                        <tr>
                            <td style="padding: 4px 0; color: #767683; font-weight: bold; width: 120px;">Company Name:</td>
                            <td style="padding: 4px 0; color: #000666; font-weight: bold;">${companyName}</td>
                        </tr>
                        <tr>
                            <td style="padding: 4px 0; color: #767683; font-weight: bold;">Contact Person:</td>
                            <td style="padding: 4px 0; color: #000666; font-weight: bold;">${contactPerson}</td>
                        </tr>
                        <tr>
                            <td style="padding: 4px 0; color: #767683; font-weight: bold;">Contact Email:</td>
                            <td style="padding: 4px 0; color: #000666; font-weight: bold;">${contactEmail}</td>
                        </tr>
                    </table>
                </div>

                ${openingsHtml}

                <div style="text-align: center; margin-bottom: 24px;">
                    <a href="${env.CLIENT_URL}/admin/partners" style="display: inline-block; background-color: #000666; color: #FFFFFF; font-size: 12px; font-weight: bold; text-decoration: none; padding: 14px 30px; border-radius: 4px; text-transform: uppercase; letter-spacing: 1px;">
                        Review Application
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 32px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 18px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;
    await send(to, `Admin Alert: New Partner Application from ${companyName} — IFIP`, html, EMAIL_SENDERS.ADMIN);
};

export const sendPendingReminderEmail = async (
    to: string,
    fullName: string | undefined,
    currentStep: number,
    resumeToken?: string,
    customSubject?: string,
    customMessage?: string,
    includeResumeLink: boolean = true,
    reportFailure = false,
) => {
    const resumeUrl = resumeToken ? `${env.CLIENT_URL}/apply?token=${resumeToken}` : `${env.CLIENT_URL}/apply`;
    const firstName = fullName ? fullName.trim().split(' ')[0] : 'Applicant';

    let subject = customSubject?.trim() || `Don't Miss Out — Complete Your IFIP Application`;
    subject = subject
        .replace(/\{\{firstName\}\}/g, firstName)
        .replace(/\{\{currentStep\}\}/g, currentStep.toString());

    const currentDate = new Date();
    const activeCohort = await Cohort.findOne({
        registrationStartDate: { $lte: currentDate },
        registrationEndDate: { $gte: currentDate },
        status: 'upcoming'
    });
    const cohortName = activeCohort ? activeCohort.name : 'the program';

    let bodyHtml = '';
    if (customMessage && customMessage.trim()) {
        let processedMessage = customMessage.trim()
            .replace(/\{\{firstName\}\}/g, firstName)
            .replace(/\{\{currentStep\}\}/g, currentStep.toString());

        const paragraphs = processedMessage.split('\n\n').map(p =>
            `<p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 16px 0;">${p.replace(/\n/g, '<br/>')}</p>`
        ).join('');
        bodyHtml = paragraphs;
    } else {
        bodyHtml = `
            <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">Don't Miss Out on Your IFIP Spot</h1>
            <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                Hello ${firstName},
            </p>
            <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                We noticed you started your application for the Islamic Finance Internship Program (IFIP) and reached <strong>Step ${currentStep} of 7</strong>.
            </p>

            <div style="background-color: #EEF2FF; border: 1px solid #C7D2FE; border-radius: 8px; padding: 20px; margin-bottom: 28px; text-align: center;">
                <p style="font-size: 14px; color: #3730A3; font-weight: bold; margin: 0 0 6px 0;">
                    🟡 Cohort Spots Are Filling Up
                </p>
                <p style="font-size: 13px; color: #4338CA; margin: 0; line-height: 1.5;">
                    Spots in ${cohortName} are <strong>limited and filling up fast</strong>. Complete and submit your application before the cohort reaches capacity — your progress is saved and waiting for you.
                </p>
            </div>
        `;
    }

    const buttonHtml = includeResumeLink ? `
        <div style="text-align: center; margin: 28px 0 32px 0;">
            <a href="${resumeUrl}" style="display: inline-block; background-color: #000666; color: #FFFFFF; font-size: 14px; font-weight: bold; text-decoration: none; padding: 16px 36px; border-radius: 6px; letter-spacing: 0.5px;">
                Resume Your Application Now
            </a>
        </div>
    ` : '';

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 56px; max-height: 56px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            <div style="${contentContainerStyle}">
                ${bodyHtml}
                ${buttonHtml}
                <div style="margin-top: 28px; padding-top: 20px; border-top: 1px solid #E7E2D8; text-align: center;">
                    <p style="font-size: 13px; color: #454652; line-height: 1.6; margin: 0 0 6px 0; font-weight: 600;">
                        Need Help or Have Questions Regarding Payment?
                    </p>
                    <p style="font-size: 12px; color: #767683; line-height: 1.6; margin: 0;">
                        Reply directly to this email: <a href="mailto:${env.EMAIL_REPLY_TO}" style="color: #000666; font-weight: bold; text-decoration: underline;">${env.EMAIL_REPLY_TO}</a><br/>
                        Call / WhatsApp Support: <a href="tel:+2349060356610" style="color: #000666; font-weight: bold; text-decoration: underline;">+234 906 035 6610</a>
                    </p>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 24px 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 15px; font-weight: bold; color: #000666; margin: 0 0 6px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">© 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>
    `;

    await send(to, subject, html, EMAIL_SENDERS.ADMISSIONS, reportFailure);
};

// ─── Partner Portal Emails ─────────────────────────────────────────────────────

const partnerWrapperStyle = "background-color: #f0f4f8; padding: 40px 16px; font-family: 'Inter', 'Segoe UI', Arial, sans-serif; min-height: 100%;";
const partnerCardStyle = "max-width: 600px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #d1d9e0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.06);";
const partnerHeaderStyle = "background-color: #0f172a; padding: 28px 32px; text-align: center;";
const partnerContentStyle = "padding: 36px 32px;";
const partnerBtnStyle = "display: inline-block; background-color: #0d9373; color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-size: 15px; font-weight: 600; letter-spacing: 0.2px; margin: 24px 0;";
const partnerFooterStyle = "background-color: #f8fafc; padding: 20px 32px; text-align: center; border-top: 1px solid #d1d9e0;";

export const sendPartnerPortalInvite = async (
    to: string,
    contactPerson: string,
    orgName: string,
    setPasswordToken: string
) => {
    const setupUrl = `${env.CLIENT_URL}/set-password?token=${setPasswordToken}`;
    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 24px; font-weight: 700; color: #0f172a; margin: 0 0 12px 0;">Partner Portal Access</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear ${contactPerson},<br><br>
                    Your organisation, <strong style="color: #0f172a;">${orgName}</strong>, has been approved as a partner on the IFIP platform. Your portal account is now ready.
                </p>
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 20px 0;">
                    Through the Partner Portal you can browse placement-ready interns, express interest in candidates, and track your placements from matching to confirmed offer.
                </p>
                <div style="text-align: center;">
                    <a href="${setupUrl}" style="${partnerBtnStyle}">Set Your Password &amp; Access Portal</a>
                </div>
                <p style="font-size: 13px; color: #94a3b8; line-height: 1.6; margin: 20px 0 0 0; text-align: center;">
                    If you did not request access, please ignore this email.
                </p>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &mdash; Islamic Finance Internship Preparatory &amp; Placement Program &copy; 2026</p>
            </div>
        </div>
    </div>`;
    await send(to, `Your IFIP Partner Portal Access — ${orgName}`, html, EMAIL_SENDERS.PARTNER);
};

export const sendInterestExpressedAlert = async (
    recipientEmail: string,
    orgName: string,
    internName: string,
    role?: string,
    workType?: string,
    interestArea?: string,
    note?: string
) => {
    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">New Partner Placement Request</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 16px 0;">
                    <strong>${orgName}</strong> has submitted an interest request for candidate <strong>${internName}</strong>.
                </p>

                <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin: 0 0 18px 0;">
                    ${role ? `<div style="margin-bottom: 8px;"><span style="font-size: 12px; font-weight: 600; color: #64748b; text-transform: uppercase;">Proposed Role:</span> <strong style="font-size: 14px; color: #0f172a; margin-left: 6px;">${role}</strong></div>` : ''}
                    ${workType ? `<div style="margin-bottom: 8px;"><span style="font-size: 12px; font-weight: 600; color: #64748b; text-transform: uppercase;">Working Mode:</span> <span style="display: inline-block; font-size: 12px; font-weight: 600; color: #0f172a; background: #e2e8f0; padding: 2px 8px; border-radius: 6px; margin-left: 6px;">${workType}</span></div>` : ''}
                    ${interestArea ? `<div style="margin-bottom: 8px;"><span style="font-size: 12px; font-weight: 600; color: #64748b; text-transform: uppercase;">Domain:</span> <strong style="font-size: 13px; color: #0d9373; margin-left: 6px;">${interestArea}</strong></div>` : ''}
                    ${note ? `<div style="margin-top: 10px; padding-top: 10px; border-top: 1px dashed #cbd5e1;"><span style="font-size: 12px; font-weight: 600; color: #64748b; text-transform: uppercase; display: block; margin-bottom: 4px;">Partner Note:</span><p style="margin: 0; font-size: 13px; color: #334155; font-style: italic;">"${note}"</p></div>` : ''}
                </div>

                <p style="font-size: 14px; color: #64748b; margin-bottom: 20px;">
                    Please log into the Admin Portal to review, approve, or decline this request.
                </p>
                <a href="${env.CLIENT_URL}/admin/partners?tab=intern-requests" style="${partnerBtnStyle}">Review Request in Admin Portal</a>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026 — Islamic Finance Internship Preparatory & Placement Program</p>
            </div>
        </div>
    </div>`;
    await send(recipientEmail, `New Placement Request: ${orgName} ➔ ${internName}`, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendInterestApprovedToPartner = async (
    to: string,
    contactPerson: string,
    orgName: string,
    internName: string,
    unsubscribeUrl?: string
) => {
    const unsubscribeSnippet = unsubscribeUrl
        ? `<p style="font-size: 11px; color: #94a3b8; text-align: center; margin: 12px 0 0 0;"><a href="${unsubscribeUrl}" style="color: #94a3b8; text-decoration: underline;">Stop receiving these emails</a></p>`
        : '';
    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Placement Approved</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 16px 0;">
                    Dear ${contactPerson},<br><br>
                    Your interest request for <strong>${internName}</strong> has been approved. A confirmed placement has been created and the intern's contact details are now available in your portal.
                </p>
                <a href="${env.CLIENT_URL}/partner-portal/placements" style="${partnerBtnStyle}">View Placements</a>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026</p>
                ${unsubscribeSnippet}
            </div>
        </div>
    </div>`;
    await send(to, `Placement Confirmed — ${internName} at ${orgName}`, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendPlacementMatchedToIntern = async (
    to: string,
    internName: string,
    orgName: string
) => {
    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">You Have Been Matched</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 16px 0;">
                    Dear ${internName},<br><br>
                    You have been matched with <strong>${orgName}</strong> for your internship placement. The organisation will be in touch to arrange next steps.
                </p>
                <a href="${env.CLIENT_URL}/dashboard" style="${partnerBtnStyle}">View Your Dashboard</a>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026</p>
            </div>
        </div>
    </div>`;
    await send(to, `Internship Match — ${orgName}`, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendInterestDeclinedToPartner = async (
    to: string,
    contactPerson: string,
    internName: string,
    reason?: string,
    unsubscribeUrl?: string
) => {
    const unsubscribeSnippet = unsubscribeUrl
        ? `<p style="font-size: 11px; color: #94a3b8; text-align: center; margin: 12px 0 0 0;"><a href="${unsubscribeUrl}" style="color: #94a3b8; text-decoration: underline;">Stop receiving these emails</a></p>`
        : '';
    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Request Update</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 16px 0;">
                    Dear ${contactPerson},<br><br>
                    Your interest request for <strong>${internName}</strong> was not approved at this time.
                </p>
                ${reason ? `<div style="background:#fef9f0; border-left: 4px solid #f59e0b; padding: 14px 16px; border-radius: 6px; margin-bottom: 16px;"><p style="margin:0; font-size:14px; color:#334155;"><strong>Reason:</strong> ${reason}</p></div>` : ''}
                <p style="font-size: 15px; color: #475569; line-height: 1.7;">You may continue browsing the intern pool and express interest in other candidates.</p>
                <a href="${env.CLIENT_URL}/partner-portal/interns" style="${partnerBtnStyle}">Browse Intern Pool</a>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026</p>
                ${unsubscribeSnippet}
            </div>
        </div>
    </div>`;
    await send(to, `Request Update — ${internName}`, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendInterviewLoggedAlert = async (
    opsEmail: string,
    orgName: string,
    internName: string,
    interviewDate: string,
    format: string,
    interviewLink?: string,
    interviewLocation?: string,
    isReschedule: boolean = false
) => {
    const headerTitle = isReschedule ? 'Interview Rescheduled' : 'Interview Scheduled';
    const subject = `${headerTitle}: ${orgName} with ${internName}`;
    const introText = isReschedule
        ? `<strong>${orgName}</strong> has updated their interview schedule with <strong>${internName}</strong>.`
        : `<strong>${orgName}</strong> has scheduled an interview with <strong>${internName}</strong>.`;

    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">${headerTitle}</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7;">
                    ${introText}<br><br>
                    ${isReschedule ? '<span style="display: inline-block; background-color: #FEF3C7; color: #92400E; padding: 6px 10px; border-radius: 4px; font-size: 12px; font-weight: 600; margin-bottom: 12px;">⚠️ Schedule Change Notice: The partner adjusted the interview time.</span><br>' : ''}
                    <strong>Interview Details:</strong><br>
                    📅 Date &amp; Time: <strong>${interviewDate}</strong><br>
                    💻 Format: <strong>${format}</strong><br>
                    ${interviewLink ? `🔗 Meeting Link: <a href="${interviewLink}" style="color: #0284c7; text-decoration: underline;">${interviewLink}</a><br>` : ''}
                    ${interviewLocation ? `📍 Location / Notes: <strong>${interviewLocation}</strong><br>` : ''}
                </p>
                <div style="margin-top: 24px;">
                    <a href="${env.CLIENT_URL}/admin/partners?tab=intern-requests" style="${partnerBtnStyle}">View Pipeline on Dashboard</a>
                </div>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026</p>
            </div>
        </div>
    </div>`;
    await send(opsEmail, subject, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendInterviewScheduledToIntern = async (
    internEmail: string,
    internName: string,
    orgName: string,
    interviewDate: string,
    format: string,
    interviewLink?: string,
    interviewLocation?: string,
    isReschedule: boolean = false
) => {
    const headerTitle = isReschedule ? 'Interview Rescheduled' : 'Interview Invitation';
    const subject = isReschedule
        ? `Interview Rescheduled with ${orgName} — IFIP Placement`
        : `Interview Invitation from ${orgName} — IFIP Placement`;

    const introText = isReschedule
        ? `Your interview with <strong>${orgName}</strong> has been rescheduled to a new date and time.`
        : `Great news! An interview has been scheduled for you with <strong>${orgName}</strong>.`;

    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">${headerTitle}</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7;">
                    Hello <strong>${internName}</strong>,<br><br>
                    ${introText}<br><br>
                    ${isReschedule ? '<span style="display: inline-block; background-color: #FEF3C7; color: #92400E; padding: 8px 12px; border-radius: 4px; font-size: 13px; font-weight: 600; margin-bottom: 14px;">Important: This new schedule replaces your previously scheduled time.</span><br>' : ''}
                    <strong>Interview Details:</strong><br>
                    📅 <strong>Date &amp; Time:</strong> ${interviewDate}<br>
                    💻 <strong>Format:</strong> ${format}<br>
                    ${interviewLink ? `🔗 <strong>Meeting Link:</strong> <a href="${interviewLink}" target="_blank" style="color: #0284c7; text-decoration: underline; word-break: break-all;">${interviewLink}</a><br>` : ''}
                    ${interviewLocation ? `📍 <strong>Location / Notes:</strong> ${interviewLocation}<br>` : ''}
                </p>
                <div style="margin-top: 24px; text-align: center;">
                    ${interviewLink ? `
                    <a href="${interviewLink}" target="_blank" style="${partnerBtnStyle}; margin-bottom: 12px; display: inline-block;">
                        Join Interview Meeting &rarr;
                    </a>
                    <br>
                    ` : ''}
                    <a href="${env.CLIENT_URL}/dashboard/placement" style="font-size: 13px; color: #0284c7; text-decoration: underline;">
                        View Placement Details on Dashboard
                    </a>
                </div>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026</p>
            </div>
        </div>
    </div>`;
    await send(internEmail, subject, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendOutcomeLoggedAlert = async (
    opsEmail: string,
    orgName: string,
    internName: string,
    outcome: 'offer_extended' | 'not_selected'
) => {
    const outcomeLabel = outcome === 'offer_extended' ? 'Placement Confirmed' : 'Not Selected';
    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Placement Outcome Update</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7;">
                    <strong>${orgName}</strong> has recorded the outcome <strong>${outcomeLabel}</strong> for participant <strong>${internName}</strong>.
                </p>
                <div style="margin-top: 24px;">
                    <a href="${env.CLIENT_URL}/admin/placements" style="${partnerBtnStyle}">View Placements on Dashboard</a>
                </div>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026</p>
            </div>
        </div>
    </div>`;
    await send(opsEmail, `Outcome: ${outcomeLabel} — ${internName} at ${orgName}`, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendOfferExtendedToIntern = async (to: string, internName: string, orgName: string) => {
    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0;">Placement Confirmed! 🎉</h1>
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 16px 0;">
                    Dear <strong>${internName}</strong>,<br><br>
                    Congratulations! <strong>${orgName}</strong> has confirmed your placement following your interview.<br><br>
                    Please log in to your dashboard to review your placement status and connect with your host partner.
                </p>
                <div style="margin-top: 24px;">
                    <a href="${env.CLIENT_URL}/dashboard/placement" style="${partnerBtnStyle}">View Placement Dashboard</a>
                </div>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026</p>
            </div>
        </div>
    </div>`;
    await send(to, `Placement Confirmed: ${orgName} — IFIP`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Account Activated Welcome Email — sent to applicants/participants when they set their password.
 */
export const sendAccountActivatedWelcomeEmail = async (to: string, fullName: string) => {
    const dashboardUrl = `${env.CLIENT_URL}/dashboard`;
    const nameStr = fullName ? fullName.trim() : 'Candidate';

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">
                    Welcome to IFIP!
                </h1>
                
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Congratulations! Your account setup is complete and your password has been set successfully. We are thrilled to officially welcome you to the <strong>Islamic Finance Internship Preparatory &amp; Placement Program (IFIP)</strong>.
                </p>

                <!-- Highlight Box -->
                <div style="background-color: #F0FFF4; border-left: 4px solid #16a34a; border-radius: 6px; padding: 20px; margin: 0 0 24px 0;">
                    <h3 style="font-size: 14px; font-weight: bold; color: #15803d; margin: 0 0 8px 0;">Your Account is Activated</h3>
                    <p style="font-size: 13px; color: #454652; line-height: 1.6; margin: 0;">
                        You can now log into your participant workspace at any time to track your progress, access training materials, and prepare for placement opportunities.
                    </p>
                </div>

                <!-- CTA Button -->
                <div style="text-align: center; margin: 32px 0;">
                    <a href="${dashboardUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 8px; font-size: 15px; font-weight: bold; letter-spacing: 0.3px;">
                        Access Your Dashboard &rarr;
                    </a>
                </div>

                <p style="font-size: 14px; color: #767683; line-height: 1.6; text-align: center; margin: 24px 0 0 0;">
                    If you have any questions or need support, simply reply directly to this email.
                </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #FDFBF7; padding: 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 4px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">&copy; 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>`;

    await send(to, 'Welcome to IFIP — Account Activated!', html, EMAIL_SENDERS.ADMISSIONS);
};

/**
 * Partner Account Activated Welcome Email — sent to partners when they set their password.
 */
export const sendPartnerActivatedWelcomeEmail = async (to: string, fullName: string) => {
    const portalUrl = `${env.CLIENT_URL}/partner-portal`;
    const nameStr = fullName ? fullName.trim() : 'Partner';

    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <!-- Header Logo -->
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            
            <div style="${partnerContentStyle}">
                <h1 style="font-size: 24px; font-weight: 700; color: #0f172a; margin: 0 0 16px 0; text-align: center;">
                    Welcome to the IFIP Partner Network!
                </h1>
                
                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>

                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 20px 0;">
                    Congratulations! Your IFIP Partner Portal setup is complete and your password has been set successfully. We are excited to officially welcome you as a partner in the <strong>Islamic Finance Internship Preparatory &amp; Placement Program (IFIP)</strong>.
                </p>

                <!-- Highlight Box -->
                <div style="background-color: #f8fafc; border-left: 4px solid #0d9373; border-radius: 6px; padding: 20px; margin: 0 0 24px 0;">
                    <h3 style="font-size: 14px; font-weight: bold; color: #0f172a; margin: 0 0 8px 0;">Your Partner Account is Active</h3>
                    <p style="font-size: 13px; color: #475569; line-height: 1.6; margin: 0;">
                        You now have full access to your Partner Portal, where you can browse placement-ready candidates, manage match requests, express interest in interns, and track your placements.
                    </p>
                </div>

                <!-- CTA Button -->
                <div style="text-align: center; margin: 32px 0;">
                    <a href="${portalUrl}" style="${partnerBtnStyle}">
                        Access Partner Portal &rarr;
                    </a>
                </div>

                <p style="font-size: 14px; color: #64748b; line-height: 1.6; text-align: center; margin: 24px 0 0 0;">
                    If you have any questions or need support, simply reply directly to this email or reach out to our partnerships team.
                </p>
            </div>

            <!-- Footer -->
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &mdash; Islamic Finance Internship Preparatory &amp; Placement Program &copy; 2026</p>
            </div>
        </div>
    </div>`;

    await send(to, 'Welcome to the IFIP Partner Network — Account Activated!', html, EMAIL_SENDERS.PARTNER);
};

/**
 * Module Notification Email — sent to paid participants when new coursework is created/published.
 */
export const sendNewModuleNotificationEmail = async (params: {
    to: string;
    recipientName: string;
    moduleTitle: string;
    moduleOrder?: number;
    estimatedDuration?: number;
    description?: string;
}) => {
    const { to, recipientName, moduleTitle, moduleOrder, estimatedDuration, description } = params;
    const nameStr = recipientName ? recipientName.trim() : 'Participant';
    const modulesUrl = `${env.CLIENT_URL}/dashboard/modules`;
    const orderLabel = moduleOrder ? `Module ${moduleOrder}: ` : 'New Module: ';
    const durationText = estimatedDuration ? `${estimatedDuration} mins estimated` : 'Self-paced';

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="display: inline-block; background-color: #EEF2FF; color: #000666; font-size: 12px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 6px 16px; border-radius: 20px;">
                        📚 New Learning Module Released
                    </span>
                </div>

                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">
                    ${orderLabel}${moduleTitle}
                </h1>
                
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    A new interactive learning module is now available in your IFIP curriculum. Log in to explore the lesson material, key concepts, and prepare for your evaluation.
                </p>

                <!-- Module Details Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-left: 4px solid #000666; border-radius: 8px; padding: 20px; margin-bottom: 28px;">
                    <h3 style="font-size: 16px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">
                        ${moduleTitle}
                    </h3>
                    ${description ? `<p style="font-size: 14px; color: #454652; line-height: 1.6; margin: 0 0 12px 0;">${description}</p>` : ''}
                    <div style="font-size: 13px; color: #767683; display: flex; gap: 16px;">
                        <span>⏱ <strong>Duration:</strong> ${durationText}</span>
                    </div>
                </div>

                <!-- CTA Button -->
                <div style="text-align: center; margin: 32px 0;">
                    <a href="${modulesUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 8px; font-size: 15px; font-weight: bold; letter-spacing: 0.3px; box-shadow: 0 4px 12px rgba(0,6,102,0.15);">
                        Start Learning Now &rarr;
                    </a>
                </div>

                <p style="font-size: 13px; color: #767683; line-height: 1.6; text-align: center; margin: 24px 0 0 0;">
                    Consistent daily progress ensures you stay on track for placement readiness.
                </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #FDFBF7; padding: 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 4px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">&copy; 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>`;

    await send(to, `New Coursework: ${moduleTitle} — IFIP`, html, EMAIL_SENDERS.ACADEMIC);
};

/**
 * Assessment Notification Email — sent to paid participants when a new assessment is released.
 */
export const sendNewAssessmentNotificationEmail = async (params: {
    to: string;
    recipientName: string;
    assessmentTitle: string;
    moduleTitle?: string;
    moduleId?: string;
    passMark?: number;
    timeLimitMinutes?: number;
    maxAttempts?: number;
}) => {
    const { to, recipientName, assessmentTitle, moduleTitle, moduleId, passMark, timeLimitMinutes, maxAttempts } = params;
    const nameStr = recipientName ? recipientName.trim() : 'Participant';
    const assessmentUrl = moduleId 
        ? `${env.CLIENT_URL}/dashboard/modules/${moduleId}` 
        : `${env.CLIENT_URL}/dashboard/modules`;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="display: inline-block; background-color: #FEF3C7; color: #92400E; font-size: 12px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 6px 16px; border-radius: 20px;">
                        🎯 Assessment Unlocked
                    </span>
                </div>

                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">
                    ${assessmentTitle}
                </h1>
                
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    A new module assessment has been published${moduleTitle ? ` for <strong>${moduleTitle}</strong>` : ''}. Complete this evaluation to demonstrate your mastery of the concepts and progress towards your certification.
                </p>

                <!-- Assessment Rules Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-left: 4px solid #10B981; border-radius: 8px; padding: 20px; margin-bottom: 28px;">
                    <h3 style="font-size: 15px; font-weight: bold; color: #000666; margin: 0 0 12px 0;">Assessment Guidelines</h3>
                    <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #454652;">
                        ${passMark ? `<tr><td style="padding: 4px 0; font-weight: bold; width: 40%;">Pass Requirement:</td><td>${passMark}% minimum score</td></tr>` : ''}
                        ${timeLimitMinutes ? `<tr><td style="padding: 4px 0; font-weight: bold; width: 40%;">Time Limit:</td><td>${timeLimitMinutes} minutes</td></tr>` : '<tr><td style="padding: 4px 0; font-weight: bold; width: 40%;">Time Limit:</td><td>Untimed</td></tr>'}
                        ${maxAttempts ? `<tr><td style="padding: 4px 0; font-weight: bold; width: 40%;">Allowed Attempts:</td><td>${maxAttempts} attempt(s)</td></tr>` : ''}
                    </table>
                </div>

                <!-- CTA Button -->
                <div style="text-align: center; margin: 32px 0;">
                    <a href="${assessmentUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 8px; font-size: 15px; font-weight: bold; letter-spacing: 0.3px; box-shadow: 0 4px 12px rgba(0,6,102,0.15);">
                        Take Assessment &rarr;
                    </a>
                </div>

                <p style="font-size: 13px; color: #767683; line-height: 1.6; text-align: center; margin: 24px 0 0 0;">
                    Make sure you have reviewed your module coursework before starting your attempt.
                </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #FDFBF7; padding: 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 4px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">&copy; 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>`;

    await send(to, `Assessment Available: ${assessmentTitle} — IFIP`, html, EMAIL_SENDERS.ACADEMIC);
};

/**
 * Resource Notification Email — sent to paid participants when a new resource is published/uploaded.
 */
export const sendNewResourceNotificationEmail = async (params: {
    to: string;
    recipientName: string;
    resourceTitle: string;
    category?: string;
    fileType?: string;
    description?: string;
}) => {
    const { to, recipientName, resourceTitle, category, fileType, description } = params;
    const nameStr = recipientName ? recipientName.trim() : 'Participant';
    const resourcesUrl = `${env.CLIENT_URL}/dashboard/resources`;
    const categoryText = category ? category.toUpperCase() : 'GENERAL';
    const typeText = fileType ? fileType.toUpperCase() : 'DOCUMENT';

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="display: inline-block; background-color: #F0F9FF; color: #006591; font-size: 12px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 6px 16px; border-radius: 20px;">
                        📁 New Resource Uploaded
                    </span>
                </div>

                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">
                    ${resourceTitle}
                </h1>
                
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    A new learning & program resource has been uploaded to your IFIP Resource Center. Log in to view or download the file.
                </p>

                <!-- Resource Details Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-left: 4px solid #006591; border-radius: 8px; padding: 20px; margin-bottom: 28px;">
                    <h3 style="font-size: 16px; font-weight: bold; color: #000666; margin: 0 0 8px 0;">
                        ${resourceTitle}
                    </h3>
                    ${description ? `<p style="font-size: 14px; color: #454652; line-height: 1.6; margin: 0 0 12px 0;">${description}</p>` : ''}
                    <div style="font-size: 13px; color: #767683;">
                        <span>🏷 <strong>Category:</strong> ${categoryText}</span> &bull;
                        <span>📄 <strong>Format:</strong> ${typeText}</span>
                    </div>
                </div>

                <!-- CTA Button -->
                <div style="text-align: center; margin: 32px 0;">
                    <a href="${resourcesUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 8px; font-size: 15px; font-weight: bold; letter-spacing: 0.3px; box-shadow: 0 4px 12px rgba(0,6,102,0.15);">
                        View Resource Center &rarr;
                    </a>
                </div>

                <p style="font-size: 13px; color: #767683; line-height: 1.6; text-align: center; margin: 24px 0 0 0;">
                    Accessing program resources regularly enhances your overall learning experience.
                </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #FDFBF7; padding: 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 4px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">&copy; 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>`;

    await send(to, `New Resource Uploaded: ${resourceTitle} — IFIP`, html, EMAIL_SENDERS.ACADEMIC);
};

/**
 * Module Task Reviewed Email — sent to participants when their task submission is reviewed.
 */
export const sendModuleTaskReviewedEmail = async (params: {
    to: string;
    fullName: string;
    moduleTitle: string;
    status: 'approved' | 'rejected' | 'needs_resubmission' | 'pending_review';
    pointsAwarded: number;
    adminFeedback?: string;
    moduleId?: string;
}) => {
    const { to, fullName, moduleTitle, status, pointsAwarded, adminFeedback, moduleId } = params;
    const nameStr = fullName ? fullName.trim() : 'Participant';
    const taskUrl = moduleId 
        ? `${env.CLIENT_URL}/dashboard/modules/${moduleId}` 
        : `${env.CLIENT_URL}/dashboard/modules`;

    const statusConfig: Record<string, { label: string; badgeLabel: string; bg: string; color: string; border: string; heading: string; subject: string; bodyParagraph: string; decisionLine: string }> = {
        approved: {
            label: 'Approved & Accepted',
            badgeLabel: '✅ Approved',
            bg: '#ECFDF5',
            color: '#065F46',
            border: '#10B981',
            heading: 'Module Task Approved!',
            subject: `Task Approved: ${moduleTitle}${pointsAwarded > 0 ? ` (+${pointsAwarded} pts)` : ''} — IFIP`,
            bodyParagraph: `Congratulations! Your practical task submission for <strong>${moduleTitle}</strong> has been reviewed and approved by our instructor team.`,
            decisionLine: 'Your submission has been accepted and points have been awarded.',
        },
        needs_resubmission: {
            label: 'Revision Requested',
            badgeLabel: '📝 Revision Requested',
            bg: '#FFFBEB',
            color: '#92400E',
            border: '#F59E0B',
            heading: 'A Little More From You — You\'re Almost There!',
            subject: `A Little More Needed: ${moduleTitle} — IFIP`,
            bodyParagraph: `Our team has looked at your submission for <strong>${moduleTitle}</strong> and left some guidance. Please review the feedback below and resubmit when ready — you're on the right track!`,
            decisionLine: 'Our team has reviewed your work and provided guidance for your next submission.',
        },
        rejected: {
            label: 'Feedback Provided',
            badgeLabel: '📋 Feedback Available',
            bg: '#F8FAFC',
            color: '#334155',
            border: '#94A3B8',
            heading: 'Submission Feedback Available',
            subject: `Submission Feedback: ${moduleTitle} — IFIP`,
            bodyParagraph: `Our team has reviewed your submission for <strong>${moduleTitle}</strong>. Please see the feedback below. If you have any questions, feel free to reach out to your programme coordinator.`,
            decisionLine: 'Our team has reviewed your submission and provided feedback.',
        },
        pending_review: {
            label: 'Under Review',
            badgeLabel: '🔄 Under Review',
            bg: '#F0F9FF',
            color: '#075985',
            border: '#0EA5E9',
            heading: 'Your Submission Is Being Reviewed',
            subject: `Submission Received — Under Review: ${moduleTitle} — IFIP`,
            bodyParagraph: `Thank you for submitting your work for <strong>${moduleTitle}</strong>. Our team has received it and will review it shortly. You'll hear from us as soon as a decision is made — hang tight!`,
            decisionLine: 'Your submission is in the review queue. No action is needed from you right now.',
        },
    };

    const currentStatus = statusConfig[status] || statusConfig.pending_review;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>
            
            <div style="${contentContainerStyle}">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="display: inline-block; background-color: ${currentStatus.bg}; color: ${currentStatus.color}; border: 1px solid ${currentStatus.border}; font-size: 12px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 6px 16px; border-radius: 20px;">
                        ${currentStatus.badgeLabel}
                    </span>
                </div>

                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">
                    ${currentStatus.heading}
                </h1>
                
                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    ${currentStatus.bodyParagraph}
                </p>

                <!-- Review Details Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-left: 4px solid ${currentStatus.border}; border-radius: 8px; padding: 20px; margin-bottom: 24px;">
                    <h3 style="font-size: 15px; font-weight: bold; color: #000666; margin: 0 0 12px 0;">Review Summary</h3>
                    <div style="font-size: 14px; color: #454652; line-height: 1.8;">
                        <div><strong>Module:</strong> ${moduleTitle}</div>
                        <div><strong>Status:</strong> <span style="color: ${currentStatus.color}; font-weight: bold;">${currentStatus.label}</span></div>
                        <div style="font-size: 13px; color: #64748B; margin-top: 4px;">${currentStatus.decisionLine}</div>
                        ${status === 'approved' && pointsAwarded > 0 ? `<div><strong>Points Awarded:</strong> <span style="color: #065F46; font-weight: bold;">+${pointsAwarded} pts</span></div>` : ''}
                    </div>
                </div>

                ${adminFeedback ? `
                <!-- Instructor Feedback Box -->
                <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-left: 4px solid #000666; border-radius: 8px; padding: 20px; margin-bottom: 24px;">
                    <h4 style="font-size: 11px; font-weight: bold; text-transform: uppercase; letter-spacing: 1px; color: #64748B; margin: 0 0 8px 0;">
                        Instructor Feedback
                    </h4>
                    <p style="font-size: 14px; color: #1E293B; line-height: 1.7; margin: 0; font-style: italic;">
                        &ldquo;${adminFeedback}&rdquo;
                    </p>
                </div>
                ` : ''}

                ${status === 'needs_resubmission' ? `
                <div style="background-color: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; padding: 14px 18px; margin-bottom: 24px; font-size: 13px; color: #92400E; line-height: 1.6;">
                    <strong>Next Steps:</strong> The submission window is still open for you. Review the feedback above, update your work, and resubmit via the module page — we look forward to seeing your next version!
                </div>
                ` : ''}

                ${status === 'pending_review' ? `
                <div style="background-color: #F0F9FF; border: 1px solid #BAE6FD; border-radius: 8px; padding: 14px 18px; margin-bottom: 24px; font-size: 13px; color: #075985; line-height: 1.6;">
                    <strong>What happens next?</strong> Our review team will assess your submission and notify you of the outcome. There's nothing more you need to do right now — just keep going with the rest of the curriculum!
                </div>
                ` : ''}

                <!-- CTA Button -->
                <div style="text-align: center; margin: 32px 0;">
                    <a href="${taskUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 8px; font-size: 15px; font-weight: bold; letter-spacing: 0.3px; box-shadow: 0 4px 12px rgba(0,6,102,0.15);">
                        View Task in Dashboard &rarr;
                    </a>
                </div>

                <p style="font-size: 13px; color: #767683; line-height: 1.6; text-align: center; margin: 24px 0 0 0;">
                    Keep up your consistent momentum through the IFIP coursework — every step forward counts!
                </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #FDFBF7; padding: 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 4px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">&copy; 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>`;

    await send(to, currentStatus.subject, html, EMAIL_SENDERS.ACADEMIC);
};

/**
 * Module Task Reminder Email — sent by admins to participants who haven't submitted yet.
 */
export const sendModuleTaskReminderEmail = async (params: {
    to: string;
    fullName: string;
    moduleTitle: string;
    taskTitle?: string;
    moduleId?: string;
}) => {
    const { to, fullName, moduleTitle, taskTitle, moduleId } = params;
    const nameStr = fullName ? fullName.trim() : 'Participant';
    const taskUrl = moduleId
        ? `${env.CLIENT_URL}/dashboard/modules/${moduleId}`
        : `${env.CLIENT_URL}/dashboard/modules`;
    const displayTask = taskTitle || moduleTitle;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>

            <div style="${contentContainerStyle}">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="display: inline-block; background-color: #F0F9FF; color: #075985; border: 1px solid #0EA5E9; font-size: 12px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 6px 16px; border-radius: 20px;">
                        📋 Friendly Reminder
                    </span>
                </div>

                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 16px 0;">
                    Your Task Submission Is Waiting!
                </h1>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 24px 0;">
                    We noticed your practical task submission for <strong>${moduleTitle}</strong> is still pending. We'd love to see your work — head over to the module page and submit as soon as possible!
                </p>

                <!-- Task Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-left: 4px solid #000666; border-radius: 8px; padding: 20px; margin-bottom: 24px;">
                    <h3 style="font-size: 15px; font-weight: bold; color: #000666; margin: 0 0 12px 0;">Pending Task</h3>
                    <div style="font-size: 14px; color: #454652; line-height: 1.8;">
                        <div><strong>Module:</strong> ${moduleTitle}</div>
                        <div><strong>Task:</strong> ${displayTask}</div>
                        <div style="font-size: 13px; color: #64748B; margin-top: 4px;">We look forward to seeing your work — please submit via the module page as soon as possible.</div>
                    </div>
                </div>

                <!-- Encouragement Box -->
                <div style="background-color: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 8px; padding: 14px 18px; margin-bottom: 24px; font-size: 13px; color: #14532D; line-height: 1.6;">
                    <strong>You've got this!</strong> Completing your task submissions is an important part of your IFIP journey and helps you build your profile for placement opportunities. Every submission counts!
                </div>

                <!-- CTA Button -->
                <div style="text-align: center; margin: 32px 0;">
                    <a href="${taskUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 8px; font-size: 15px; font-weight: bold; letter-spacing: 0.3px; box-shadow: 0 4px 12px rgba(0,6,102,0.15);">
                        Go to Module &rarr;
                    </a>
                </div>

                <p style="font-size: 13px; color: #767683; line-height: 1.6; text-align: center; margin: 24px 0 0 0;">
                    If you have any questions or need support, please reach out to your programme coordinator.
                </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #FDFBF7; padding: 24px; text-align: center; border-top: 1px solid #E7E2D8;">
                <h3 style="font-family: Georgia, serif; font-size: 14px; font-weight: bold; color: #000666; margin: 0 0 4px 0;">Islamic Finance Internship Program</h3>
                <p style="font-size: 11px; color: #767683; margin: 0;">&copy; 2026 Islamic Finance Internship Program. All rights reserved.</p>
            </div>
        </div>
    </div>`;

    await send(to, `Reminder: Your Task Submission for ${moduleTitle} — IFIP`, html, EMAIL_SENDERS.ACADEMIC);
};

// ═══════════════════════════════════════════════════════════════════════════════
// JOB OPENING NOTIFICATION EMAILS
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Admin Alert: New job opening submitted by partner for review.
 */
export const sendAdminJobOpeningCreatedEmail = async (
    adminEmail: string,
    openingTitle: string,
    orgName: string,
    workMode: string,
    location?: string,
    slots?: number
) => {
    const adminUrl = `${env.CLIENT_URL}/admin/job-openings`;
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">New Job Opening Pending Review</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    A partner organisation has submitted a new job opening that requires administrative verification before being published to participants.
                </p>
                <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-left: 4px solid #000666; border-radius: 6px; padding: 18px; margin-bottom: 24px;">
                    <div style="font-size: 14px; line-height: 1.8;">
                        <div><strong>Role:</strong> ${openingTitle}</div>
                        <div><strong>Organisation:</strong> ${orgName}</div>
                        <div><strong>Work Mode:</strong> ${workMode}</div>
                        ${location ? `<div><strong>Location:</strong> ${location}</div>` : ''}
                        ${slots ? `<div><strong>Open Positions:</strong> ${slots}</div>` : ''}
                    </div>
                </div>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${adminUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        Review Job Opening
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program &bull; Administrative Operations</p>
            </div>
        </div>
    </div>`;

    await send(adminEmail, `New Job Opening for Review: ${openingTitle} (${orgName})`, html, EMAIL_SENDERS.ADMIN);
};

/**
 * Partner Alert: Job opening approved and declared open.
 */
export const sendPartnerJobOpeningOpenedEmail = async (
    partnerEmail: string,
    contactPerson: string,
    openingTitle: string,
    unsubscribeUrl?: string
) => {
    const portalUrl = `${env.CLIENT_URL}/partner-portal/job-openings`;
    const nameStr = contactPerson ? contactPerson.trim() : 'Partner';
    const unsubscribeSnippet = unsubscribeUrl
        ? `<p style="font-size: 11px; color: #94a3b8; margin: 8px 0 0 0;"><a href="${unsubscribeUrl}" style="color: #94a3b8; text-decoration: underline;">Stop receiving these emails</a></p>`
        : '';
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">Job Opening Approved</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    Your job opening for <strong>${openingTitle}</strong> has been reviewed and verified by our programme administration. It is now live and accepting applications from qualified participants.
                </p>
                <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 24px 0;">
                    You will receive notifications as candidates apply. You can review candidate details, CVs, and requirement responses directly from your partner portal.
                </p>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${portalUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        View Job Opening
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program</p>
                ${unsubscribeSnippet}
            </div>
        </div>
    </div>`;

    await send(partnerEmail, `Job Opening Approved: ${openingTitle}`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Partner Alert: Job opening rejected or requires edits.
 */
export const sendPartnerJobOpeningRejectedEmail = async (
    partnerEmail: string,
    contactPerson: string,
    openingTitle: string,
    adminNotes?: string,
    unsubscribeUrl?: string
) => {
    const portalUrl = `${env.CLIENT_URL}/partner-portal/job-openings`;
    const nameStr = contactPerson ? contactPerson.trim() : 'Partner';
    const unsubscribeSnippet = unsubscribeUrl
        ? `<p style="font-size: 11px; color: #94a3b8; margin: 8px 0 0 0;"><a href="${unsubscribeUrl}" style="color: #94a3b8; text-decoration: underline;">Stop receiving these emails</a></p>`
        : '';
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">Job Opening Review Update</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    Our programme administration has completed reviewing your submission for <strong>${openingTitle}</strong>. At this time, the opening could not be published.
                </p>
                ${adminNotes ? `
                <div style="background-color: #FEF2F2; border: 1px solid #FECACA; border-left: 4px solid #DC2626; border-radius: 6px; padding: 16px; margin-bottom: 24px;">
                    <div style="font-size: 14px; color: #991B1B; font-weight: bold; margin-bottom: 6px;">Administrator Feedback:</div>
                    <div style="font-size: 14px; color: #7F1D1D; line-height: 1.6;">${adminNotes}</div>
                </div>` : ''}
                <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 24px 0;">
                    Please log in to your partner portal if you wish to adjust the details or create a revised opening.
                </p>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${portalUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        Go to Partner Portal
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program</p>
                ${unsubscribeSnippet}
            </div>
        </div>
    </div>`;

    await send(partnerEmail, `Update Regarding Job Opening: ${openingTitle}`, html, EMAIL_SENDERS.PLACEMENT);
};

export const sendParticipantCvRequestedEmail = async (
    to: string,
    company: Pick<IPartnerOrganization, 'name' | 'description' | 'sectorTags'>,
    requestPath: string,
) => {
    const escapeText = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const requestUrl = new URL(requestPath, env.CLIENT_URL);
    const sectors = company.sectorTags?.join(', ');
    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; color: #000666;">A partner requested your CV</h1>
                <p><strong>${escapeText(company.name)}</strong> is requesting your CV.</p>
                ${company.description ? `<p>${escapeText(company.description)}</p>` : ''}
                ${sectors ? `<p><strong>Sectors:</strong> ${escapeText(sectors)}</p>` : ''}
                <p>Sign in to review the request and upload or update your CV under Settings → Documents.</p>
                <p><a href="${requestUrl.href}" style="display: inline-block; background-color: #000666; color: #ffffff; padding: 12px 20px; border-radius: 6px; text-decoration: none;">View CV request</a></p>
            </div>
        </div>
    </div>`;
    await send(to, 'A partner requested your CV — IFIP', html, EMAIL_SENDERS.PLACEMENT, true);
};

/**
 * Participant Alert: New job opening announced.
 */
export const sendParticipantJobOpeningAnnouncedEmail = async (
    to: string,
    recipientName: string,
    openingTitle: string,
    orgName: string,
    workMode: string,
    location?: string
) => {
    const dashboardUrl = `${env.CLIENT_URL}/dashboard/job-openings`;
    const nameStr = recipientName ? recipientName.trim() : 'Participant';
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">New Job Opening Announced</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    A new placement opportunity is now available for applications:
                </p>
                <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-left: 4px solid #000666; border-radius: 6px; padding: 18px; margin-bottom: 24px;">
                    <div style="font-size: 14px; line-height: 1.8;">
                        <div><strong>Role:</strong> ${openingTitle}</div>
                        <div><strong>Organisation:</strong> ${orgName}</div>
                        <div><strong>Work Mode:</strong> ${workMode}</div>
                        ${location ? `<div><strong>Location:</strong> ${location}</div>` : ''}
                    </div>
                </div>
                <div style="background-color: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 6px; padding: 14px; margin-bottom: 24px; font-size: 13px; color: #14532D; line-height: 1.6;">
                    <strong>Application Requirements:</strong> To submit an application, you must have at most 1 uncompleted coursework practical task remaining. You can check your task status and submit your application materials on your dashboard.
                </div>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${dashboardUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        View and Apply
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program</p>
            </div>
        </div>
    </div>`;

    await send(to, `New Placement Opening: ${openingTitle} at ${orgName}`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Partner Alert: A candidate applied to a job opening.
 */
export const sendPartnerNewJobApplicationAlertEmail = async (
    partnerEmail: string,
    contactPerson: string,
    openingTitle: string,
    applicantName: string
) => {
    const portalUrl = `${env.CLIENT_URL}/partner-portal/job-openings`;
    const nameStr = contactPerson ? contactPerson.trim() : 'Partner';
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">New Application Received</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    A new candidate, <strong>${applicantName}</strong>, has applied for your job opening: <strong>${openingTitle}</strong>.
                </p>
                <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 24px 0;">
                    All applicants have verified their required coursework and task submissions. You can review their CV, requirement answers, and schedule an interview directly from your partner portal.
                </p>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${portalUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        Review Candidate Application
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program</p>
            </div>
        </div>
    </div>`;

    await send(partnerEmail, `New Application for ${openingTitle}: ${applicantName}`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Participant Confirmation: Application successfully submitted.
 */
export const sendJobApplicationSubmittedEmail = async (
    applicantEmail: string,
    applicantName: string,
    openingTitle: string,
    orgName: string
) => {
    const dashboardUrl = `${env.CLIENT_URL}/dashboard/job-openings`;
    const nameStr = applicantName ? applicantName.trim() : 'Participant';
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">Application Submitted</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    Your application for the position of <strong>${openingTitle}</strong> at <strong>${orgName}</strong> has been successfully received.
                </p>
                <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 24px 0;">
                    The partner organisation will review your profile and submission materials. If selected for an interview, you will be notified via email and in-app alert with the schedule details.
                </p>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${dashboardUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        View Your Applications
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program</p>
            </div>
        </div>
    </div>`;

    await send(applicantEmail, `Application Submitted: ${openingTitle} at ${orgName}`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Participant Alert: Interview scheduled for job opening application.
 */
export const sendJobApplicationInterviewScheduledEmail = async (
    applicantEmail: string,
    applicantName: string,
    openingTitle: string,
    orgName: string,
    interviewDate: string,
    format: string,
    interviewLink?: string,
    interviewLocation?: string,
    isReschedule: boolean = false
) => {
    const dashboardUrl = `${env.CLIENT_URL}/dashboard/job-openings`;
    const nameStr = applicantName ? applicantName.trim() : 'Participant';
    const headerTitle = isReschedule ? 'Interview Rescheduled' : 'Interview Scheduled';
    const subject = `${headerTitle}: ${openingTitle} at ${orgName}`;

    const introText = isReschedule
        ? `<strong>${orgName}</strong> has updated the interview schedule for your application for <strong>${openingTitle}</strong>. Please take note of your new date and time below:`
        : `<strong>${orgName}</strong> has reviewed your application for <strong>${openingTitle}</strong> and scheduled an interview.`;

    const rescheduleAlertBanner = isReschedule
        ? `<div style="background-color: #FEF3C7; border: 1px solid #FCD34D; border-left: 4px solid #D97706; border-radius: 6px; padding: 14px 16px; margin-bottom: 22px; font-size: 13px; color: #92400E; line-height: 1.5;">
            <strong>Important — Schedule Change:</strong> This interview has been rescheduled by the organisation and replaces your previously scheduled time slot.
           </div>`
        : '';

    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">${headerTitle}</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    ${introText}
                </p>
                ${rescheduleAlertBanner}
                <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-left: 4px solid #000666; border-radius: 6px; padding: 18px; margin-bottom: 24px;">
                    <div style="font-size: 14px; line-height: 1.8;">
                        <div><strong>Role:</strong> ${openingTitle}</div>
                        <div><strong>Organisation:</strong> ${orgName}</div>
                        <div><strong>Date and Time:</strong> ${interviewDate}</div>
                        <div><strong>Format:</strong> ${format}</div>
                        ${interviewLink ? `<div><strong>Meeting Link:</strong> <a href="${interviewLink}" style="color: #000666; word-break: break-all;">${interviewLink}</a></div>` : ''}
                        ${interviewLocation ? `<div><strong>Location:</strong> ${interviewLocation}</div>` : ''}
                    </div>
                </div>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${dashboardUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        View Application Details
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program</p>
            </div>
        </div>
    </div>`;

    await send(applicantEmail, subject, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Admin Alert: Partner scheduled or rescheduled an interview for a job opening application.
 */
export const sendAdminJobApplicationInterviewScheduledAlert = async (
    adminEmail: string,
    orgName: string,
    candidateName: string,
    jobTitle: string,
    interviewDate: string,
    format: string,
    interviewLink?: string,
    interviewLocation?: string,
    isReschedule: boolean = false
) => {
    const adminUrl = `${env.CLIENT_URL}/admin/job-openings`;
    const headerTitle = isReschedule ? 'Job Interview Rescheduled' : 'Job Interview Scheduled';
    const subject = `[Admin Alert] Interview ${isReschedule ? 'Rescheduled' : 'Scheduled'}: ${jobTitle} - ${orgName} (${candidateName})`;

    const introText = isReschedule
        ? `<strong>${orgName}</strong> has rescheduled their interview with applicant <strong>${candidateName}</strong> for <strong>${jobTitle}</strong>.`
        : `<strong>${orgName}</strong> has scheduled an interview with applicant <strong>${candidateName}</strong> for <strong>${jobTitle}</strong>.`;

    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">${headerTitle}</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    ${introText}
                </p>
                ${isReschedule ? `<div style="background-color: #FEF3C7; border: 1px solid #FCD34D; border-left: 4px solid #D97706; border-radius: 6px; padding: 10px 14px; margin-bottom: 20px; font-size: 13px; color: #92400E;"><strong>Reschedule Notice:</strong> The partner adjusted the interview schedule for this applicant.</div>` : ''}
                <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-left: 4px solid #000666; border-radius: 6px; padding: 18px; margin-bottom: 24px;">
                    <div style="font-size: 14px; line-height: 1.8;">
                        <div><strong>Organisation:</strong> ${orgName}</div>
                        <div><strong>Role:</strong> ${jobTitle}</div>
                        <div><strong>Candidate:</strong> ${candidateName}</div>
                        <div><strong>Date &amp; Time:</strong> ${interviewDate}</div>
                        <div><strong>Format:</strong> ${format}</div>
                        ${interviewLink ? `<div><strong>Meeting Link:</strong> <a href="${interviewLink}" style="color: #000666; word-break: break-all;">${interviewLink}</a></div>` : ''}
                        ${interviewLocation ? `<div><strong>Location / Notes:</strong> ${interviewLocation}</div>` : ''}
                    </div>
                </div>
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${adminUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        View Job Openings on Dashboard
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program &bull; Administrative Operations</p>
            </div>
        </div>
    </div>`;

    await send(adminEmail, `Job Interview Scheduled: ${orgName} with ${candidateName} (${jobTitle})`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Candidate Interview Reminder
 */
export const sendInterviewReminderToCandidate = async (
    candidateEmail: string,
    candidateName: string,
    orgName: string,
    roleTitle: string,
    interviewDate: string,
    format: string,
    timeframeLabel: string,
    interviewLink?: string,
    interviewLocation?: string
) => {
    const dashboardUrl = `${env.CLIENT_URL}/dashboard`;
    const nameStr = candidateName ? candidateName.trim() : 'Participant';
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">Interview Reminder</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    This is a reminder that your interview with <strong>${orgName}</strong> for <strong>${roleTitle}</strong> is scheduled ${timeframeLabel}.
                </p>
                <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-left: 4px solid #000666; border-radius: 6px; padding: 18px; margin-bottom: 24px;">
                    <div style="font-size: 14px; line-height: 1.8;">
                        <div><strong>Role:</strong> ${roleTitle}</div>
                        <div><strong>Organisation:</strong> ${orgName}</div>
                        <div><strong>Date &amp; Time:</strong> ${interviewDate}</div>
                        <div><strong>Format:</strong> ${format}</div>
                        ${interviewLink ? `<div><strong>Meeting Link:</strong> <a href="${interviewLink}" style="color: #000666; word-break: break-all;">${interviewLink}</a></div>` : ''}
                        ${interviewLocation ? `<div><strong>Location / Notes:</strong> ${interviewLocation}</div>` : ''}
                    </div>
                </div>
                <div style="text-align: center; margin: 28px 0;">
                    ${interviewLink ? `
                    <a href="${interviewLink}" target="_blank" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold; margin-bottom: 12px;">
                        Join Interview Meeting
                    </a><br>
                    ` : ''}
                    <a href="${dashboardUrl}" style="font-size: 13px; color: #0284c7; text-decoration: underline;">
                        View on Dashboard
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program</p>
            </div>
        </div>
    </div>`;

    await send(candidateEmail, `Reminder: Interview with ${orgName} (${timeframeLabel})`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Partner Interview Reminder
 */
export const sendInterviewReminderToPartner = async (
    partnerEmail: string,
    partnerContactName: string,
    candidateName: string,
    roleTitle: string,
    interviewDate: string,
    format: string,
    timeframeLabel: string,
    interviewLink?: string,
    interviewLocation?: string
) => {
    const portalUrl = `${env.CLIENT_URL}/partner-portal`;
    const nameStr = partnerContactName ? partnerContactName.trim() : 'Partner';
    const html = `
    <div style="font-family: Arial, sans-serif; background-color: #F8F9FA; padding: 40px 10px; margin: 0;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #E7E2D8;">
            <div style="background-color: #000666; padding: 28px 24px; text-align: center;">
                <h1 style="color: #ffffff; font-family: Georgia, serif; font-size: 20px; margin: 0;">Interview Reminder</h1>
            </div>
            <div style="padding: 32px 24px; color: #1E293B;">
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">
                    Dear <strong>${nameStr}</strong>,
                </p>
                <p style="font-size: 15px; line-height: 1.6; margin: 0 0 20px 0;">
                    This is a reminder that your scheduled interview with candidate <strong>${candidateName}</strong> for <strong>${roleTitle}</strong> is ${timeframeLabel}.
                </p>
                <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-left: 4px solid #000666; border-radius: 6px; padding: 18px; margin-bottom: 24px;">
                    <div style="font-size: 14px; line-height: 1.8;">
                        <div><strong>Candidate:</strong> ${candidateName}</div>
                        <div><strong>Role:</strong> ${roleTitle}</div>
                        <div><strong>Date &amp; Time:</strong> ${interviewDate}</div>
                        <div><strong>Format:</strong> ${format}</div>
                        ${interviewLink ? `<div><strong>Meeting Link:</strong> <a href="${interviewLink}" style="color: #000666; word-break: break-all;">${interviewLink}</a></div>` : ''}
                        ${interviewLocation ? `<div><strong>Location / Notes:</strong> ${interviewLocation}</div>` : ''}
                    </div>
                </div>
                <div style="text-align: center; margin: 28px 0;">
                    ${interviewLink ? `
                    <a href="${interviewLink}" target="_blank" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 12px 30px; border-radius: 6px; font-size: 14px; font-weight: bold; margin-bottom: 12px;">
                        Open Meeting Link
                    </a><br>
                    ` : ''}
                    <a href="${portalUrl}" style="font-size: 13px; color: #0284c7; text-decoration: underline;">
                        Go to Partner Portal
                    </a>
                </div>
            </div>
            <div style="background-color: #FDFBF7; padding: 20px; text-align: center; border-top: 1px solid #E7E2D8;">
                <p style="font-size: 12px; color: #64748B; margin: 0;">Islamic Finance Internship Program &bull; Partner Network</p>
            </div>
        </div>
    </div>`;

    await send(partnerEmail, `Reminder: Interview with ${candidateName} (${timeframeLabel})`, html, EMAIL_SENDERS.PLACEMENT);
};

/**
 * Job Opening Closed — Candidate Notification
 *
 * Sent to every applicant who was still in an active (non-terminal) state
 * when a partner closes a job opening. Worded with care: acknowledges the
 * effort, explains the position has been filled, and encourages continued
 * engagement with the programme.
 */
export const sendJobOpeningClosedEmail = async (
    to: string,
    candidateName: string,
    jobTitle: string,
    orgName: string
) => {
    const dashboardUrl = `${env.CLIENT_URL}/dashboard/job-openings`;

    const html = `
    <div style="${wrapperStyle}">
        <div style="${cardStyle}">
            <!-- Header Logo -->
            <div style="padding: 40px 32px 0 32px; text-align: center;">
                <img src="${LOGO_HEADER_URL}" style="height: 64px; max-height: 64px; width: auto; display: block; margin: 0 auto;" alt="IFIP Logo">
                <div style="width: 80px; height: 4px; background-color: #000666; margin: 24px auto 0 auto; border-radius: 2px;"></div>
            </div>

            <div style="${contentContainerStyle}">
                <h1 style="font-family: Georgia, serif; font-size: 26px; font-weight: bold; color: #000666; text-align: center; margin: 0 0 8px 0;">
                    Application Update
                </h1>
                <p style="font-size: 13px; color: #64748B; text-align: center; margin: 0 0 32px 0; letter-spacing: 0.5px; text-transform: uppercase;">
                    ${jobTitle} &bull; ${orgName}
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 16px 0;">
                    Dear <strong>${candidateName}</strong>,
                </p>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Thank you for the time and effort you invested in your application for the
                    <strong>${jobTitle}</strong> position at <strong>${orgName}</strong>.
                    We genuinely appreciate your interest and the quality of your engagement throughout
                    the process.
                </p>

                <!-- Status Card -->
                <div style="background-color: #FDFBF7; border: 1px solid #E7E2D8; border-left: 4px solid #94A3B8; border-radius: 6px; padding: 20px; margin-bottom: 24px;">
                    <table style="width: 100%; border-collapse: collapse;">
                        <tr>
                            <td style="vertical-align: top; width: 32px; font-size: 20px;">📋</td>
                            <td style="vertical-align: top;">
                                <h3 style="font-size: 13px; font-weight: bold; color: #1E293B; margin: 0 0 6px 0;">Position Now Filled</h3>
                                <p style="font-size: 14px; color: #454652; line-height: 1.6; margin: 0;">
                                    After a thorough review, <strong>${orgName}</strong> has moved forward with another
                                    candidate for this role. The position is now closed. This decision reflects
                                    the highly competitive nature of the selection and is in no way a reflection
                                    of your capabilities or potential.
                                </p>
                            </td>
                        </tr>
                    </table>
                </div>

                <p style="font-size: 15px; color: #454652; line-height: 1.7; margin: 0 0 20px 0;">
                    Your profile remains active and visible across our partner network. We will keep you informed and notify you
                    as new opportunities become available.
                </p>

                <!-- CTA -->
                <div style="text-align: center; margin: 28px 0;">
                    <a href="${dashboardUrl}" style="display: inline-block; background-color: #000666; color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 6px; font-size: 14px; font-weight: bold;">
                        Visit Job Board
                    </a>
                </div>

                <p style="font-size: 14px; color: #64748B; line-height: 1.6; text-align: center; margin: 0;">
                    Keep going — the right match is out there. We remain in your corner.
                </p>
            </div>

            <!-- Footer -->
            <div style="background-color: #000666; padding: 24px 32px; text-align: center;">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 32px; width: auto; margin-bottom: 12px;" alt="IFIP">
                <p style="font-size: 12px; color: rgba(255,255,255,0.6); margin: 0;">
                    Islamic Finance Internship Program &bull; <a href="${env.CLIENT_URL}" style="color: rgba(255,255,255,0.7); text-decoration: none;">ifip.org</a>
                </p>
            </div>
        </div>
    </div>`;

    await send(
        to,
        `Update on Your Application — ${jobTitle} at ${orgName}`,
        html,
        EMAIL_SENDERS.PARTNER
    );
};

// ═══════════════════════════════════════════════════════════════════════════════
// DIGEST EMAIL TEMPLATES — Partner batched notifications
// ═══════════════════════════════════════════════════════════════════════════════

export interface InterviewDigestEntry {
    candidateName: string;
    roleTitle: string;
    formattedDate: string;
    format: string;
    timeframeLabel: string;
    interviewLink?: string;
    interviewLocation?: string;
}

/**
 * Partner Digest: Multiple upcoming interviews in a single email.
 * Sent by the interview reminder cron when a partner org has ≥1 upcoming
 * interviews in the same reminder window — consolidates all into one email.
 */
export const sendInterviewReminderDigestToPartner = async (
    partnerEmail: string,
    contactName: string,
    orgName: string,
    interviews: InterviewDigestEntry[]
) => {
    const portalUrl = `${env.CLIENT_URL}/partner-portal`;
    const nameStr = contactName ? contactName.trim() : 'Partner';
    const count = interviews.length;
    const isUrgent = interviews.some(i => i.timeframeLabel.includes('1 hour'));

    const interviewRows = interviews.map((iv, idx) => `
        <tr style="background-color: ${idx % 2 === 0 ? '#f8fafc' : '#ffffff'};">
            <td style="padding: 12px 14px; font-size: 13px; color: #1e293b; border-bottom: 1px solid #e2e8f0;">
                <strong>${iv.candidateName}</strong>
            </td>
            <td style="padding: 12px 14px; font-size: 13px; color: #475569; border-bottom: 1px solid #e2e8f0;">
                ${iv.roleTitle}
            </td>
            <td style="padding: 12px 14px; font-size: 13px; color: #475569; border-bottom: 1px solid #e2e8f0;">
                📅 ${iv.formattedDate}<br>
                <span style="font-size: 11px; color: #64748b;">💻 ${iv.format}</span>
                ${iv.interviewLink ? `<br><a href="${iv.interviewLink}" style="font-size: 11px; color: #0284c7; text-decoration: underline;">Join Link</a>` : ''}
                ${iv.interviewLocation ? `<br><span style="font-size: 11px; color: #64748b;">📍 ${iv.interviewLocation}</span>` : ''}
            </td>
            <td style="padding: 12px 14px; font-size: 12px; border-bottom: 1px solid #e2e8f0; text-align: center;">
                <span style="display: inline-block; background-color: ${isUrgent ? '#FEF3C7' : '#EFF6FF'}; color: ${isUrgent ? '#92400E' : '#1D4ED8'}; padding: 3px 10px; border-radius: 12px; font-weight: 600; white-space: nowrap;">
                    ${iv.timeframeLabel}
                </span>
            </td>
        </tr>`).join('');

    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="display: inline-block; background-color: ${isUrgent ? '#FEF3C7' : '#EFF6FF'}; color: ${isUrgent ? '#92400E' : '#1D4ED8'}; font-size: 12px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 6px 16px; border-radius: 20px;">
                        ${isUrgent ? '⚡ Interviews Starting Soon' : '📅 Upcoming Interview Schedule'}
                    </span>
                </div>

                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 8px 0; text-align: center;">
                    You Have ${count} Interview${count > 1 ? 's' : ''} Scheduled
                </h1>

                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 0 0 24px 0;">
                    Dear <strong>${nameStr}</strong>,<br><br>
                    Here is a summary of your upcoming interview${count > 1 ? 's' : ''} from <strong>${orgName}</strong>. Please ensure all arrangements are confirmed before the scheduled time.
                </p>

                <!-- Interview Table -->
                <div style="overflow-x: auto; border-radius: 8px; border: 1px solid #e2e8f0;">
                    <table style="width: 100%; border-collapse: collapse; font-family: Arial, sans-serif;">
                        <thead>
                            <tr style="background-color: #0f172a;">
                                <th style="padding: 12px 14px; text-align: left; font-size: 12px; font-weight: 600; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.5px;">Candidate</th>
                                <th style="padding: 12px 14px; text-align: left; font-size: 12px; font-weight: 600; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.5px;">Role</th>
                                <th style="padding: 12px 14px; text-align: left; font-size: 12px; font-weight: 600; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.5px;">Date & Format</th>
                                <th style="padding: 12px 14px; text-align: center; font-size: 12px; font-weight: 600; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.5px;">When</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${interviewRows}
                        </tbody>
                    </table>
                </div>

                <div style="margin-top: 28px; text-align: center;">
                    <a href="${portalUrl}" style="${partnerBtnStyle}">Open Partner Portal →</a>
                </div>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026 &mdash; Islamic Finance Internship Preparatory &amp; Placement Program</p>
            </div>
        </div>
    </div>`;

    const subject = count > 1
        ? `Upcoming Interviews (${count}) — ${orgName}`
        : `Upcoming Interview Reminder — ${interviews[0].candidateName}`;

    await send(partnerEmail, subject, html, EMAIL_SENDERS.PLACEMENT);
};

export interface ApplicationDigestEntry {
    applicantName: string;
    submittedAt: Date;
}

/**
 * Partner Digest: Multiple new job applications bundled into one email.
 * Sent by the job application digest cron, once per cycle per opening.
 * Partners never receive one email per applicant — only this periodic digest.
 */
export const sendPartnerJobApplicationDigestEmail = async (
    partnerEmail: string,
    contactPerson: string,
    openingTitle: string,
    orgName: string,
    applicants: ApplicationDigestEntry[],
    unsubscribeUrl?: string
) => {
    const portalUrl = `${env.CLIENT_URL}/partner-portal/job-openings`;
    const nameStr = contactPerson ? contactPerson.trim() : 'Partner';
    const count = applicants.length;
    const unsubscribeSnippet = unsubscribeUrl
        ? `<p style="font-size: 11px; color: #94a3b8; margin: 8px 0 0 0;"><a href="${unsubscribeUrl}" style="color: #94a3b8; text-decoration: underline;">Stop receiving these emails</a></p>`
        : '';

    const applicantRows = applicants.map((a, idx) => {
        const date = new Date(a.submittedAt).toLocaleString('en-GB', {
            day: 'numeric', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit',
            timeZone: 'Africa/Lagos',
        });
        return `
        <tr style="background-color: ${idx % 2 === 0 ? '#f8fafc' : '#ffffff'};">
            <td style="padding: 11px 14px; font-size: 13px; color: #1e293b; border-bottom: 1px solid #e2e8f0;">
                <strong>${a.applicantName}</strong>
            </td>
            <td style="padding: 11px 14px; font-size: 12px; color: #64748b; border-bottom: 1px solid #e2e8f0;">
                ${date}
            </td>
        </tr>`;
    }).join('');

    const html = `
    <div style="${partnerWrapperStyle}">
        <div style="${partnerCardStyle}">
            <div style="${partnerHeaderStyle}">
                <img src="${LOGO_WHITE_WORDMARK_URL}" style="height: 40px; width: auto; display: block; margin: 0 auto;" alt="IFIP">
            </div>
            <div style="${partnerContentStyle}">
                <div style="text-align: center; margin-bottom: 20px;">
                    <span style="display: inline-block; background-color: #ecfdf5; color: #065f46; font-size: 12px; font-weight: bold; letter-spacing: 1px; text-transform: uppercase; padding: 6px 16px; border-radius: 20px;">
                        📥 New Applications Received
                    </span>
                </div>

                <h1 style="font-size: 22px; font-weight: 700; color: #0f172a; margin: 0 0 8px 0; text-align: center;">
                    ${count} New Applicant${count > 1 ? 's' : ''} for <br>"${openingTitle}"
                </h1>

                <p style="font-size: 15px; color: #475569; line-height: 1.7; margin: 16px 0 24px 0;">
                    Dear <strong>${nameStr}</strong>,<br><br>
                    The following candidate${count > 1 ? 's have' : ' has'} applied to your <strong>${openingTitle}</strong> opening at <strong>${orgName}</strong> since the last notification. You can review their CVs, cover notes, and task responses directly in your partner portal.
                </p>

                <!-- Applicant Table -->
                <div style="overflow-x: auto; border-radius: 8px; border: 1px solid #e2e8f0; margin-bottom: 28px;">
                    <table style="width: 100%; border-collapse: collapse; font-family: Arial, sans-serif;">
                        <thead>
                            <tr style="background-color: #0d9373;">
                                <th style="padding: 12px 14px; text-align: left; font-size: 12px; font-weight: 600; color: #ffffff; text-transform: uppercase; letter-spacing: 0.5px;">Applicant</th>
                                <th style="padding: 12px 14px; text-align: left; font-size: 12px; font-weight: 600; color: #ffffff; text-transform: uppercase; letter-spacing: 0.5px;">Applied At</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${applicantRows}
                        </tbody>
                    </table>
                </div>

                <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 14px 18px; margin-bottom: 24px; font-size: 13px; color: #14532d; line-height: 1.6;">
                    All applicants have met the required coursework task standards. Review their profiles, shortlist candidates, and schedule interviews from the portal.
                </div>

                <div style="text-align: center;">
                    <a href="${portalUrl}" style="${partnerBtnStyle}">Review Applications →</a>
                </div>
            </div>
            <div style="${partnerFooterStyle}">
                <p style="font-size: 12px; color: #94a3b8; margin: 0;">IFIP &copy; 2026 &mdash; Islamic Finance Internship Preparatory &amp; Placement Program</p>
                ${unsubscribeSnippet}
            </div>
        </div>
    </div>`;

    const subject = count > 1
        ? `${count} New Applicants for "${openingTitle}" — IFIP`
        : `New Application for "${openingTitle}": ${applicants[0].applicantName}`;

    await send(partnerEmail, subject, html, EMAIL_SENDERS.PLACEMENT);
};

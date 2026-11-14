import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../config/logger';

export interface EmailOptions {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SentEmailRecord extends EmailOptions {
  sentAt: Date;
}

class EmailService {
  private transporter: Transporter | null = null;
  public mockInbox: SentEmailRecord[] = [];

  constructor() {
    this.initializeTransporter();
  }

  private initializeTransporter(): void {
    if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
      try {
        const isGmail = env.SMTP_HOST.toLowerCase().includes('gmail');
        const cleanPass = env.SMTP_PASS.replace(/\s+/g, '');

        this.transporter = nodemailer.createTransport(
          isGmail
            ? {
                service: 'gmail',
                auth: {
                  user: env.SMTP_USER,
                  pass: cleanPass,
                },
              }
            : {
                host: env.SMTP_HOST,
                port: env.SMTP_PORT,
                secure: env.SMTP_SECURE,
                auth: {
                  user: env.SMTP_USER,
                  pass: cleanPass,
                },
              }
        );
        logger.info(
          `SMTP Transporter initialized for ${isGmail ? 'Gmail service' : `host: ${env.SMTP_HOST}:${env.SMTP_PORT}`}`
        );
      } catch (err: any) {
        logger.warn(`Failed to initialize SMTP transporter: ${err.message}. Using console/memory fallback.`);
      }
    } else {
      logger.info('SMTP not configured or in test/dev mode. Emails will be logged to console/memory.');
    }
  }

  async sendMail(options: EmailOptions): Promise<boolean> {
    const record: SentEmailRecord = {
      ...options,
      sentAt: new Date(),
    };

    this.mockInbox.push(record);
    if (this.mockInbox.length > 100) {
      this.mockInbox.shift();
    }

    // In automated test runs, avoid sending real emails over network to keep tests fast and prevent spam
    if (process.env.NODE_ENV === 'test') {
      logger.debug(`[TEST EMAIL DISPATCH] Mocked send to ${options.to}: "${options.subject}"`);
      return true;
    }

    if (this.transporter) {
      try {
        await this.transporter.sendMail({
          from: env.SMTP_FROM,
          to: options.to,
          subject: options.subject,
          text: options.text,
          html: options.html,
        });
        logger.info(`Email sent successfully to ${options.to}: "${options.subject}"`);
        return true;
      } catch (err: any) {
        logger.error(`Error sending email via SMTP to ${options.to}: ${err.message}`);
        return false;
      }
    }

    logger.info(`[MOCK EMAIL DISPATCH] To: ${options.to} | Subject: ${options.subject}`);
    return true;
  }

  /**
   * 1. Send Email Verification OTP during Partner Signup
   */
  async sendRegistrationOtp(email: string, name: string, otp: string): Promise<boolean> {
    const subject = `${otp} is your Helping Services Partner Email Verification Code`;
    const text = `Hi ${name},\n\nThank you for signing up as a delivery partner with Helping Services.\n\nYour 6-digit email verification code is: ${otp}\n\nThis code will expire in ${env.OTP_EXPIRES_IN_MINUTES} minutes.\n\nBest regards,\nHelping Services Partner Team`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #2563eb; text-align: center;">Helping Services Partner Portal</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>Thank you for initiating your partner application. Please verify your email address using the one-time code below:</p>
        <div style="background-color: #f1f5f9; padding: 16px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #0f172a; border-radius: 6px; margin: 24px 0;">
          ${otp}
        </div>
        <p style="color: #64748b; font-size: 14px;">This code will expire in <strong>${env.OTP_EXPIRES_IN_MINUTES} minutes</strong>. Please do not share this code.</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
        <p style="color: #94a3b8; font-size: 12px; text-align: center;">Helping Services &bull; Partner Operations Ecosystem</p>
      </div>
    `;

    return this.sendMail({ to: email, subject, text, html });
  }

  /**
   * 2. Send Post-KYC Application Under Review Email
   */
  async sendKycSubmittedConfirmation(email: string, name: string): Promise<boolean> {
    const subject = `Thank you for joining Helping Services! Your application is under review`;
    const text = `Hi ${name},\n\nThank you for completing your partner KYC application with Helping Services.\n\nYour application and uploaded documents (Aadhaar, PAN, and live photo) have been submitted to our operations team for review.\n\nOnce approved by the admin, you will receive an email containing your official 6-digit Partner ID (starting with P followed by 5 digits, e.g. P10001) and your login password.\n\nThank you for your patience!\n\nBest regards,\nHelping Services Partner Team`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #2563eb; text-align: center;">Helping Services Partner Portal</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>🎉 <strong>Thank you for joining us!</strong></p>
        <p>Your partner registration and KYC documents (Aadhaar, PAN card, and live verification photo) have been successfully received and are currently under review by our operations team.</p>
        <div style="background-color: #eff6ff; border-left: 4px solid #3b82f6; padding: 16px; margin: 20px 0; border-radius: 4px;">
          <p style="margin: 0; color: #1e40af; font-weight: 600;">What happens next?</p>
          <p style="margin: 8px 0 0 0; color: #1e3a8a; font-size: 14px;">
            Once our administration panel verifies your documents, you will receive an approval email containing your <strong>6-digit Partner ID</strong> (starting with 'P' followed by 5 digits) along with your <strong>login password</strong>.
          </p>
        </div>
        <p style="color: #64748b; font-size: 14px;">Please wait for the review process to complete. If any further information is needed, our support team will reach out to you.</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
        <p style="color: #94a3b8; font-size: 12px; text-align: center;">Helping Services &bull; Partner Operations Ecosystem</p>
      </div>
    `;

    return this.sendMail({ to: email, subject, text, html });
  }

  /**
   * 3. Send Admin Approval Email with 6-Digit Partner ID and Password
   */
  async sendAdminApprovalCredentials(
    email: string,
    name: string,
    partnerId: string,
    temporaryPassword: string
  ): Promise<boolean> {
    const subject = `Congratulations! Your Partner Account is Approved — Login Details Inside`;
    const text = `Hi ${name},\n\nCongratulations! Your Helping Services Partner Application has been approved by admin.\n\nHere are your login credentials:\n• Partner ID: ${partnerId}\n• Password: ${temporaryPassword}\n\nYou can now log in to the Helping Services Partner App using your Partner ID and Password.\n\nFor your security, we recommend that you change your password after logging in.\n\nWelcome aboard!\n\nBest regards,\nHelping Services Partner Team`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #10b981; border-radius: 8px;">
        <h2 style="color: #059669; text-align: center;">Welcome to Helping Services!</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>We are excited to inform you that your partner account has been <strong>approved</strong> by our admin team! You are now an active delivery partner.</p>
        
        <div style="background-color: #ecfdf5; border: 1px solid #a7f3d0; padding: 20px; border-radius: 6px; margin: 24px 0;">
          <h3 style="margin-top: 0; color: #065f46;">Your Login Credentials</h3>
          <p style="margin: 6px 0; font-size: 16px;"><strong>Partner ID:</strong> <span style="font-family: monospace; font-size: 18px; color: #047857; font-weight: bold;">${partnerId}</span></p>
          <p style="margin: 6px 0; font-size: 16px;"><strong>Password:</strong> <span style="font-family: monospace; font-size: 18px; color: #047857; font-weight: bold;">${temporaryPassword}</span></p>
        </div>

        <p style="color: #4b5563; font-size: 14px;"><strong>Next Steps:</strong></p>
        <ol style="color: #4b5563; font-size: 14px; padding-left: 20px;">
          <li>Open the Helping Services Partner App.</li>
          <li>Log in using your 6-digit Partner ID (<code>${partnerId}</code>) and your password.</li>
          <li>For security, we recommend you change your password using the in-app profile settings.</li>
          <li>Activate your wallet by adding your UPI or Bank Account details to start receiving delivery payouts!</li>
        </ol>

        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
        <p style="color: #94a3b8; font-size: 12px; text-align: center;">Helping Services &bull; Partner Operations Ecosystem</p>
      </div>
    `;

    return this.sendMail({ to: email, subject, text, html });
  }

  /**
   * 4. Send Admin Rejection Email
   */
  async sendAdminRejectionNotice(email: string, name: string, reason?: string): Promise<boolean> {
    const subject = `Update on your Helping Services Partner Application`;
    const text = `Hi ${name},\n\nThank you for your interest in joining Helping Services as a partner.\n\nAfter reviewing your application and documents, we regret to inform you that we are unable to approve your application at this time.\n${reason ? `Reason: ${reason}\n` : ''}\nWe thank you for your effort and wish you better luck for next time.\n\nBest regards,\nHelping Services Partner Team`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #ef4444; border-radius: 8px;">
        <h2 style="color: #dc2626; text-align: center;">Helping Services Partner Application</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>Thank you for taking the time to apply to join Helping Services as a partner.</p>
        <p>After careful evaluation of your documents and application details, we regret to inform you that your application could not be approved at this time.</p>
        ${
          reason
            ? `<div style="background-color: #fef2f2; border-left: 4px solid #ef4444; padding: 12px; margin: 16px 0;">
                <p style="margin: 0; color: #991b1b; font-size: 14px;"><strong>Reason:</strong> ${reason}</p>
              </div>`
            : ''
        }
        <p style="color: #4b5563;">We sincerely thank you for your interest and wish you the best of luck for future opportunities.</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
        <p style="color: #94a3b8; font-size: 12px; text-align: center;">Helping Services &bull; Partner Operations Ecosystem</p>
      </div>
    `;

    return this.sendMail({ to: email, subject, text, html });
  }

  /**
   * 5. Send Forgot Password OTP
   */
  async sendForgotPasswordOtp(email: string, otp: string): Promise<boolean> {
    const subject = `${otp} is your Helping Services Password Reset Code`;
    const text = `Hello,\n\nYou requested to reset your password for your Helping Services Partner Account.\n\nYour 6-digit password reset code is: ${otp}\n\nThis code will expire in ${env.OTP_EXPIRES_IN_MINUTES} minutes.\n\nIf you did not request this, please secure your account immediately.\n\nBest regards,\nHelping Services Partner Team`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #2563eb; text-align: center;">Password Reset Request</h2>
        <p>Hello,</p>
        <p>You requested to reset the password for your Helping Services Partner Account. Use the one-time code below to set a new password:</p>
        <div style="background-color: #f1f5f9; padding: 16px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #0f172a; border-radius: 6px; margin: 24px 0;">
          ${otp}
        </div>
        <p style="color: #64748b; font-size: 14px;">This code will expire in <strong>${env.OTP_EXPIRES_IN_MINUTES} minutes</strong>. If you did not make this request, please contact support.</p>
      </div>
    `;

    return this.sendMail({ to: email, subject, text, html });
  }

  /**
   * 6. Send Payout Transfer Confirmation Email
   */
  async sendPayoutProcessedNotification(
    email: string,
    name: string,
    amount: number,
    destination: string,
    refId: string
  ): Promise<boolean> {
    const subject = `Payout Processed: ₹${amount.toFixed(2)} transferred to your account`;
    const text = `Hi ${name},\n\nYour payout request for ₹${amount.toFixed(2)} has been approved by admin and successfully transferred to your ${destination}.\n\nReference ID: ${refId}\n\nThank you for your hard work with Helping Services!\n\nBest regards,\nHelping Services Partner Team`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 24px; border: 1px solid #10b981; border-radius: 8px;">
        <h2 style="color: #059669; text-align: center;">Payout Successful</h2>
        <p>Hi <strong>${name}</strong>,</p>
        <p>Your withdrawal payout of <strong>₹${amount.toFixed(2)}</strong> has been approved by admin and transferred.</p>
        <div style="background-color: #ecfdf5; padding: 16px; border-radius: 6px; margin: 20px 0;">
          <p style="margin: 4px 0;"><strong>Transferred To:</strong> ${destination}</p>
          <p style="margin: 4px 0;"><strong>Reference ID:</strong> ${refId}</p>
          <p style="margin: 4px 0;"><strong>Date:</strong> ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</p>
        </div>
        <p style="color: #64748b; font-size: 14px;">Keep up the great work delivering with Helping Services!</p>
      </div>
    `;

    return this.sendMail({ to: email, subject, text, html });
  }

  getLatestEmailFor(email: string): SentEmailRecord | undefined {
    return [...this.mockInbox].reverse().find((m) => m.to.toLowerCase() === email.toLowerCase());
  }

  clearMockInbox(): void {
    this.mockInbox = [];
  }
}

export const emailService = new EmailService();


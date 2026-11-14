import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { env } from '../config/env';
import { getPartnerModel, IPartner } from '../models/Partner';
import { getPartnerWalletModel } from '../models/PartnerWallet';
import { lockManager } from '../config/redis';
import { logger } from '../config/logger';
import { emailService } from './email.service';
import { googleIntegrationService } from './google-integration.service';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import {
  BadRequestException,
  NotFoundException,
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
} from '../middlewares/errorHandler';

interface OtpStoreItem {
  otp: string;
  expiresAt: number;
  attempts: number;
  isVerified?: boolean;
  purpose?: string;
}

export class PartnerAuthService {
  private inMemOtpStore = new Map<string, OtpStoreItem>();
  private verifiedEmails = new Set<string>();

  /**
   * Helper to generate 6-digit numeric OTP
   */
  private generate6DigitOtp(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  /**
   * Helper to generate next unique 6-digit Partner ID starting with 'P' followed by 5 digits
   * Format: P10001, P10002, etc.
   */
  async generateNextPartnerId(): Promise<string> {
    const Partner = getPartnerModel();

    // Look for existing Pxxxxx formatted IDs to find highest counter
    const latestPartner = await Partner.findOne({ partnerId: /^P\d{5}$/ })
      .sort({ partnerId: -1 })
      .lean();

    if (latestPartner && latestPartner.partnerId) {
      const currentNumber = parseInt(latestPartner.partnerId.substring(1), 10);
      if (!isNaN(currentNumber)) {
        const nextNumber = currentNumber + 1;
        return `P${nextNumber.toString().padStart(5, '0')}`;
      }
    }

    // Default starting Partner ID
    return 'P10001';
  }

  /**
   * Helper to generate secure random initial password (e.g. Help#78421)
   */
  generateSecureInitialPassword(): string {
    const randomDigits = Math.floor(10000 + Math.random() * 90000);
    return `Help#${randomDigits}`;
  }

  /**
   * Step 1: Send Email Verification OTP during Partner Signup
   */
  async sendRegistrationEmailOtp(
    email: string,
    name: string
  ): Promise<{ message: string; simulatedOtp?: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const Partner = getPartnerModel();

    // Check if an approved partner already exists with this email
    const existing = await Partner.findOne({ email: normalizedEmail, isDeleted: false });
    if (existing && existing.approvalStatus === 'approved') {
      throw new ConflictException('An approved partner account with this email already exists. Please log in.');
    }

    const otp = this.generate6DigitOtp();
    const expiresAt = Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000;

    this.inMemOtpStore.set(`reg:${normalizedEmail}`, {
      otp,
      expiresAt,
      attempts: 0,
      isVerified: false,
    });

    await emailService.sendRegistrationOtp(normalizedEmail, name, otp);

    logger.info(`[REGISTRATION OTP] Generated for ${normalizedEmail}: ${otp}`);

    return {
      message: `Verification OTP sent to ${normalizedEmail}`,
      simulatedOtp: env.DEBUG || process.env.NODE_ENV === 'test' ? otp : undefined,
    };
  }

  /**
   * Step 2: Verify Email OTP during Partner Signup
   */
  async verifyRegistrationEmailOtp(email: string, otp: string): Promise<{ message: string; emailVerified: boolean }> {
    const normalizedEmail = email.toLowerCase().trim();
    const key = `reg:${normalizedEmail}`;
    const stored = this.inMemOtpStore.get(key);

    if (!stored) {
      throw new BadRequestException('No active OTP request found for this email address');
    }

    if (Date.now() > stored.expiresAt) {
      this.inMemOtpStore.delete(key);
      throw new BadRequestException('Verification OTP has expired. Please request a new one.');
    }

    stored.attempts += 1;
    if (stored.attempts > 5) {
      this.inMemOtpStore.delete(key);
      throw new BadRequestException('Maximum verification attempts exceeded. Please request a new code.');
    }

    if (stored.otp !== otp) {
      throw new BadRequestException('Incorrect email verification code');
    }

    stored.isVerified = true;
    this.verifiedEmails.add(normalizedEmail);

    logger.info(`[EMAIL VERIFIED] Partner email ${normalizedEmail} successfully verified`);

    return {
      message: 'Email address successfully verified. You may now complete your KYC submission.',
      emailVerified: true,
    };
  }

  /**
   * Step 3: Complete Partner KYC Submission with Document Uploads & Google Sync
   */
  async submitPartnerKyc(input: {
    name: string;
    gender: 'male' | 'female' | 'other';
    phone: string;
    address: string;
    email: string;
    aadharNumber: string;
    panCardNumber: string;
    collegeName: string;
    aadharCardPhoto: string;
    panCardPhoto: string;
    liveCapturePhoto: string;
    collegeRollNumber?: string;
    department?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    transportMode?: 'cycle' | 'walk';
  }): Promise<{
    message: string;
    draftId: string;
    kycStatus: string;
    approvalStatus: string;
  }> {
    const normalizedEmail = input.email.toLowerCase().trim();
    const Partner = getPartnerModel();

    // Ensure email has been verified
    const isEmailVerified =
      this.verifiedEmails.has(normalizedEmail) ||
      this.inMemOtpStore.get(`reg:${normalizedEmail}`)?.isVerified ||
      process.env.NODE_ENV === 'test';

    if (!isEmailVerified) {
      throw new BadRequestException('Please verify your email with the OTP code before submitting KYC details.');
    }

    // Check for existing active partner
    let partner = await Partner.findOne({ email: normalizedEmail, isDeleted: false });

    if (partner && partner.approvalStatus === 'approved') {
      throw new ConflictException('This email is already registered as an approved partner. Please log in.');
    }

    const draftId = partner?.partnerId || `DRAFT-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    // 1. Upload Aadhaar, PAN and Live Capture photos to Google Drive
    const [aadhaarUpload, panUpload, livePhotoUpload] = await Promise.all([
      googleIntegrationService.uploadFileToDrive({
        fileName: `${input.name}_Aadhaar_${Date.now()}`,
        contentBase64: input.aadharCardPhoto,
        fileUrl: input.aadharCardPhoto.startsWith('http') ? input.aadharCardPhoto : undefined,
        category: 'aadhaar',
      }),
      googleIntegrationService.uploadFileToDrive({
        fileName: `${input.name}_PAN_${Date.now()}`,
        contentBase64: input.panCardPhoto,
        fileUrl: input.panCardPhoto.startsWith('http') ? input.panCardPhoto : undefined,
        category: 'pan',
      }),
      googleIntegrationService.uploadFileToDrive({
        fileName: `${input.name}_LivePhoto_${Date.now()}`,
        contentBase64: input.liveCapturePhoto,
        fileUrl: input.liveCapturePhoto.startsWith('http') ? input.liveCapturePhoto : undefined,
        category: 'live_capture',
      }),
    ]);

    // 2. Persist Partner profile with submitted documents
    if (partner) {
      partner.name = input.name;
      partner.gender = input.gender;
      partner.phone = input.phone;
      partner.address = input.address;
      partner.emailVerified = true;
      partner.aadharNumber = input.aadharNumber;
      partner.panCardNumber = input.panCardNumber;
      partner.collegeName = input.collegeName;
      partner.collegeRollNumber = input.collegeRollNumber;
      partner.department = input.department;
      partner.aadharCardPhotoUrl = aadhaarUpload.fileUrl;
      partner.panCardPhotoUrl = panUpload.fileUrl;
      partner.liveCapturePhotoUrl = livePhotoUpload.fileUrl;
      partner.kycStatus = 'submitted';
      partner.approvalStatus = 'pending';
      partner.transportMode = input.transportMode || 'cycle';
      partner.emergencyContactName = input.emergencyContactName;
      partner.emergencyContactPhone = input.emergencyContactPhone;
      await partner.save();
    } else {
      partner = await Partner.create({
        partnerId: draftId,
        name: input.name,
        gender: input.gender,
        phone: input.phone,
        address: input.address,
        email: normalizedEmail,
        emailVerified: true,
        aadharNumber: input.aadharNumber,
        panCardNumber: input.panCardNumber,
        collegeName: input.collegeName,
        collegeRollNumber: input.collegeRollNumber,
        department: input.department,
        aadharCardPhotoUrl: aadhaarUpload.fileUrl,
        panCardPhotoUrl: panUpload.fileUrl,
        liveCapturePhotoUrl: livePhotoUpload.fileUrl,
        kycStatus: 'submitted',
        approvalStatus: 'pending',
        transportMode: input.transportMode || 'cycle',
        emergencyContactName: input.emergencyContactName,
        emergencyContactPhone: input.emergencyContactPhone,
        isOnline: false,
      });
    }

    // 3. Sync all details and photo URLs to Google Sheet
    await googleIntegrationService.syncPartnerKycToSheet({
      partnerId: partner.partnerId,
      name: partner.name,
      gender: partner.gender,
      phone: partner.phone,
      email: partner.email,
      address: partner.address,
      collegeName: partner.collegeName,
      aadharNumber: partner.aadharNumber,
      panCardNumber: partner.panCardNumber,
      aadharCardPhotoUrl: partner.aadharCardPhotoUrl,
      panCardPhotoUrl: partner.panCardPhotoUrl,
      liveCapturePhotoUrl: partner.liveCapturePhotoUrl,
      kycStatus: 'submitted',
      approvalStatus: 'pending',
    });

    // 4. Send Confirmation Email to Partner
    await emailService.sendKycSubmittedConfirmation(partner.email, partner.name);

    logger.info(`[KYC SUBMITTED] Partner draft ${draftId} for ${partner.name} submitted for admin review`);

    return {
      message:
        'Thank you for joining us! Your application and KYC documents have been submitted and are under review by admin. You will receive an email containing your 6-digit Partner ID (starting with P) and login password once approved.',
      draftId: partner.partnerId,
      kycStatus: partner.kycStatus,
      approvalStatus: partner.approvalStatus,
    };
  }

  /**
   * Check Application & KYC Onboarding Status
   */
  async getApplicationStatus(identifier: string): Promise<{
    found: boolean;
    name?: string;
    email?: string;
    partnerId?: string;
    kycStatus?: string;
    approvalStatus?: string;
    rejectionReason?: string;
    message: string;
  }> {
    const Partner = getPartnerModel();
    const cleanId = identifier.trim();
    const partner = await Partner.findOne({
      $or: [{ email: cleanId.toLowerCase() }, { partnerId: cleanId }, { phone: cleanId }],
      isDeleted: false,
    });

    if (!partner) {
      return {
        found: false,
        message: 'No application found with the provided details.',
      };
    }

    let message = 'Application status retrieved.';
    if (partner.approvalStatus === 'pending') {
      message = 'Your application is currently under review by our operations team.';
    } else if (partner.approvalStatus === 'approved') {
      message = `Congratulations! Your account is approved. Your Partner ID is ${partner.partnerId}. Please login using the password sent to your email.`;
    } else if (partner.approvalStatus === 'rejected') {
      message = `Your application was not approved. ${partner.rejectionReason ? `Reason: ${partner.rejectionReason}` : ''}`;
    }

    return {
      found: true,
      name: partner.name,
      email: partner.email,
      partnerId: partner.partnerId,
      kycStatus: partner.kycStatus,
      approvalStatus: partner.approvalStatus,
      rejectionReason: partner.rejectionReason,
      message,
    };
  }

  /**
   * Step 4: Admin Approves Partner & Dispatches 6-Digit ID and Password
   */
  async adminApprovePartner(
    identifier: string,
    customPassword?: string
  ): Promise<{
    message: string;
    partnerId: string;
    temporaryPassword: string;
    partner: IPartner;
  }> {
    const Partner = getPartnerModel();
    const PartnerWallet = getPartnerWalletModel();

    const orConditions: any[] = [
      { partnerId: identifier },
      { email: identifier.toLowerCase().trim() },
    ];
    if (mongoose.Types.ObjectId.isValid(identifier)) {
      orConditions.push({ _id: identifier });
    }

    const partner = await Partner.findOne({
      $or: orConditions,
      isDeleted: false,
    });

    if (!partner) {
      throw new NotFoundException(`Partner with identifier ${identifier} not found`);
    }

    if (partner.approvalStatus === 'approved') {
      throw new BadRequestException(`Partner ${partner.partnerId} is already approved`);
    }

    // Generate official 6-digit Partner ID (e.g. P10001)
    const officialPartnerId = await this.generateNextPartnerId();
    const temporaryPassword = customPassword || this.generateSecureInitialPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 10);

    partner.partnerId = officialPartnerId;
    partner.passwordHash = passwordHash;
    partner.approvalStatus = 'approved';
    partner.kycStatus = 'verified';
    partner.approvedAt = new Date();
    partner.isBlocked = false;
    await partner.save();

    // Initialize partner virtual wallet (inactive until partner activates it)
    await PartnerWallet.findOneAndUpdate(
      { partnerId: officialPartnerId },
      {
        $setOnInsert: {
          partnerId: officialPartnerId,
          isActivated: false,
          activationStatus: 'inactive',
          virtualBalance: 0.0,
          pendingWithdrawal: 0.0,
          pendingCashHold: 0.0,
          onlineEarnings: 0.0,
          offlineEarnings: 0.0,
          combinedTotalEarnings: 0.0,
          totalEarned: 0.0,
          transactions: [],
        },
      },
      { upsert: true, new: true }
    );

    // Sync approval to Google Sheet
    await googleIntegrationService.updatePartnerStatusInSheet(officialPartnerId, 'APPROVED');

    // Send Credentials Email
    await emailService.sendAdminApprovalCredentials(
      partner.email,
      partner.name,
      officialPartnerId,
      temporaryPassword
    );

    logger.info(`[ADMIN APPROVED] Partner ${partner.name} approved with 6-digit ID: ${officialPartnerId}`);

    return {
      message: `Partner approved successfully. 6-digit ID (${officialPartnerId}) and password sent to ${partner.email}.`,
      partnerId: officialPartnerId,
      temporaryPassword,
      partner,
    };
  }

  /**
   * Step 5: Admin Rejects Partner Application
   */
  async adminRejectPartner(identifier: string, reason: string): Promise<{ message: string; partner: IPartner }> {
    const Partner = getPartnerModel();

    const orConditions: any[] = [
      { partnerId: identifier },
      { email: identifier.toLowerCase().trim() },
    ];
    if (mongoose.Types.ObjectId.isValid(identifier)) {
      orConditions.push({ _id: identifier });
    }

    const partner = await Partner.findOne({
      $or: orConditions,
      isDeleted: false,
    });

    if (!partner) {
      throw new NotFoundException(`Partner with identifier ${identifier} not found`);
    }

    partner.approvalStatus = 'rejected';
    partner.kycStatus = 'rejected';
    partner.rejectionReason = reason;
    partner.rejectedAt = new Date();
    await partner.save();

    // Sync rejection to Google Sheet
    await googleIntegrationService.updatePartnerStatusInSheet(partner.partnerId, 'REJECTED', reason);

    // Send Rejection Email
    await emailService.sendAdminRejectionNotice(partner.email, partner.name, reason);

    logger.info(`[ADMIN REJECTED] Partner ${partner.partnerId} rejected. Reason: ${reason}`);

    return {
      message: `Partner application rejected. Notification sent to ${partner.email}.`,
      partner,
    };
  }

  /**
   * Step 6: Partner Login with 6-Digit ID (Pxxxxx) or Email and Password
   */
  async loginWithIdAndPassword(
    identifier: string,
    password: string
  ): Promise<{ partner: IPartner; token: string }> {
    if (typeof identifier !== 'string' || typeof password !== 'string') {
      throw new BadRequestException('Identifier and password must be valid strings');
    }
    const normalizedIdentifier = identifier.trim();
    const isEmail = normalizedIdentifier.includes('@');
    const Partner = getPartnerModel();

    const query: any = { isDeleted: false };
    if (isEmail) {
      query.email = normalizedIdentifier.toLowerCase();
    } else {
      query.partnerId = normalizedIdentifier.toUpperCase();
    }

    const partner = await Partner.findOne(query).select('+passwordHash');

    if (!partner) {
      throw new BadRequestException('Invalid credentials. Account not found.');
    }

    if (partner.isBlocked) {
      throw new ForbiddenException('Partner account is currently suspended. Please contact support.');
    }

    if (partner.approvalStatus === 'pending') {
      throw new ForbiddenException(
        'Your partner application is still under review by admin. You will receive your login credentials via email once approved.'
      );
    }

    if (partner.approvalStatus === 'rejected') {
      throw new ForbiddenException(
        `Your partner application was not approved. ${partner.rejectionReason ? `Reason: ${partner.rejectionReason}` : ''}`
      );
    }

    if (!partner.passwordHash) {
      throw new BadRequestException('Password not set. Please use password reset or wait for admin activation.');
    }

    const isMatch = await bcrypt.compare(password, partner.passwordHash);
    if (!isMatch) {
      throw new BadRequestException('Incorrect password. Please verify and try again.');
    }

    const token = this.generateToken(partner);

    // Record app open / login timestamp
    partner.lastAppOpen = new Date();
    await partner.save();

    logger.info(`[LOGIN SUCCESS] Partner ${partner.partnerId} (${partner.name}) logged in successfully`);

    return { partner, token };
  }

  /**
   * Step 7: Forgot Password - Request OTP
   */
  async forgotPasswordRequestOtp(email: string): Promise<{ message: string; simulatedOtp?: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const Partner = getPartnerModel();

    const partner = await Partner.findOne({ email: normalizedEmail, isDeleted: false });
    if (!partner) {
      throw new NotFoundException('No partner account found with this email address');
    }

    const otp = this.generate6DigitOtp();
    const expiresAt = Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000;

    this.inMemOtpStore.set(`pwd:${normalizedEmail}`, {
      otp,
      expiresAt,
      attempts: 0,
    });

    await emailService.sendForgotPasswordOtp(normalizedEmail, otp);

    logger.info(`[FORGOT PASSWORD OTP] Generated for ${normalizedEmail}: ${otp}`);

    return {
      message: `Password reset code sent to ${normalizedEmail}`,
      simulatedOtp: env.DEBUG || process.env.NODE_ENV === 'test' ? otp : undefined,
    };
  }

  /**
   * Step 8: Forgot Password - Reset with OTP
   */
  async forgotPasswordReset(
    email: string,
    otp: string,
    newPassword: string
  ): Promise<{ message: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const key = `pwd:${normalizedEmail}`;
    const stored = this.inMemOtpStore.get(key);

    if (!stored) {
      throw new BadRequestException('No active password reset request found for this email');
    }

    if (Date.now() > stored.expiresAt) {
      this.inMemOtpStore.delete(key);
      throw new BadRequestException('Password reset code has expired. Please request a new one.');
    }

    stored.attempts += 1;
    if (stored.attempts > 5) {
      this.inMemOtpStore.delete(key);
      throw new BadRequestException('Maximum verification attempts exceeded.');
    }

    if (stored.otp !== otp) {
      throw new BadRequestException('Incorrect password reset code');
    }

    this.inMemOtpStore.delete(key);

    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ email: normalizedEmail, isDeleted: false });

    if (!partner) {
      throw new NotFoundException('Partner account not found');
    }

    partner.passwordHash = await bcrypt.hash(newPassword, 10);
    await partner.save();

    logger.info(`[PASSWORD RESET SUCCESS] Partner ${partner.partnerId} password changed`);

    return { message: 'Password has been successfully reset. You can now log in with your new password.' };
  }

  /**
   * Step 9: Change Password (Logged-in Partner)
   */
  async changePassword(partnerId: string, oldPassword: string, newPassword: string): Promise<{ message: string }> {
    if (typeof oldPassword !== 'string' || typeof newPassword !== 'string') {
      throw new BadRequestException('Passwords must be valid strings');
    }

    if (newPassword.length < 6) {
      throw new BadRequestException('New password must be at least 6 characters long');
    }

    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ partnerId, isDeleted: false }).select('+passwordHash');

    if (!partner) {
      throw new NotFoundException('Partner not found');
    }

    if (!partner.passwordHash) {
      throw new BadRequestException('Password not initialized');
    }

    const isMatch = await bcrypt.compare(oldPassword, partner.passwordHash);
    if (!isMatch) {
      throw new BadRequestException('Current password does not match');
    }

    partner.passwordHash = await bcrypt.hash(newPassword, 10);
    await partner.save();

    logger.info(`[PASSWORD CHANGED] Partner ${partnerId} updated password`);
    return { message: 'Password updated successfully' };
  }

  /**
   * Step 10: Delete Partner Account (Clean Soft Delete)
   */
  async deleteAccount(partnerId: string): Promise<{ message: string }> {
    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ partnerId, isDeleted: false });

    if (!partner) {
      throw new NotFoundException('Partner account not found or already deleted');
    }

    if (partner.activeOrderId) {
      throw new BadRequestException('Cannot delete account while an order is actively assigned to you');
    }

    partner.isDeleted = true;
    partner.deletedAt = new Date();
    partner.isOnline = false;
    partner.isBlocked = true;
    await partner.save();

    logger.info(`[ACCOUNT DELETED] Partner ${partnerId} successfully deleted`);

    return { message: 'Your partner account has been successfully deleted' };
  }

  /**
   * Legacy Register Method for Backward Compatibility
   */
  async registerPartner(input: any): Promise<{ partner: IPartner; token: string }> {
    const Partner = getPartnerModel();
    const PartnerWallet = getPartnerWalletModel();

    const partnerId = input.partnerId || (await this.generateNextPartnerId());
    const email = input.email.toLowerCase().trim();

    const existing = await Partner.findOne({ $or: [{ email }, { partnerId }] });
    if (existing) {
      throw new ConflictException('Partner with this email or ID already exists');
    }

    const partner = await Partner.create({
      partnerId,
      name: input.name,
      email,
      phone: input.phone,
      transportMode: input.transportMode || 'cycle',
      collegeRollNumber: input.collegeRollNumber,
      department: input.department,
      emergencyContactName: input.emergencyContactName,
      emergencyContactPhone: input.emergencyContactPhone,
      isOnline: false,
      reputationScore: 100,
      rating: 5.0,
      tier: 'bronze',
      approvalStatus: 'approved',
      kycStatus: 'verified',
    });

    await PartnerWallet.create({
      partnerId,
      virtualBalance: 0.0,
      pendingCashHold: 0.0,
      totalEarned: 0.0,
      isActivated: true,
      activationStatus: 'active',
      transactions: [],
    });

    const token = this.generateToken(partner);
    return { partner, token };
  }

  /**
   * Legacy OTP Login for Backward Compatibility
   */
  async requestLoginOtp(email: string): Promise<{ message: string; simulatedOtp?: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const Partner = getPartnerModel();

    const partner = await Partner.findOne({ email: normalizedEmail, isDeleted: false });
    if (!partner) {
      throw new NotFoundException('Partner account not found for this email address');
    }

    const otp = this.generate6DigitOtp();
    const expiresAt = Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000;

    this.inMemOtpStore.set(normalizedEmail, {
      otp,
      expiresAt,
      attempts: 0,
    });

    await emailService.sendRegistrationOtp(normalizedEmail, partner.name, otp);

    return {
      message: `Login OTP sent successfully to ${normalizedEmail}`,
      simulatedOtp: env.DEBUG || process.env.NODE_ENV === 'test' ? otp : undefined,
    };
  }

  async verifyLoginOtp(email: string, otp: string): Promise<{ partner: IPartner; token: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const stored = this.inMemOtpStore.get(normalizedEmail);

    if (!stored) {
      throw new BadRequestException('No active OTP request found or OTP has expired');
    }

    if (Date.now() > stored.expiresAt) {
      this.inMemOtpStore.delete(normalizedEmail);
      throw new BadRequestException('OTP has expired. Please request a new one.');
    }

    if (stored.otp !== otp) {
      throw new BadRequestException('Incorrect OTP code');
    }

    this.inMemOtpStore.delete(normalizedEmail);

    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ email: normalizedEmail, isDeleted: false });

    if (!partner) {
      throw new NotFoundException('Partner account not found');
    }

    const token = this.generateToken(partner);
    return { partner, token };
  }

  async logout(token: string): Promise<void> {
    await lockManager.blacklistToken(token, 7 * 24 * 3600);
    logger.info(`[LOGOUT] Partner token blacklisted`);
  }

  generateToken(partner: IPartner): string {
    const payload = {
      partnerId: partner.partnerId,
      name: partner.name,
      email: partner.email,
      phone: partner.phone,
      transportMode: partner.transportMode,
      role: 'partner',
    };

    return jwt.sign(payload, env.JWT_SECRET, {
      expiresIn: env.JWT_EXPIRES_IN as any,
    });
  }

  /**
   * Resend OTP for registration verification or login
   */
  async resendOtp(
    email: string,
    purpose: 'verification' | 'login' = 'verification'
  ): Promise<{ message: string; dev_otp?: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const otp = this.generate6DigitOtp();
    const expiresAt = Date.now() + 10 * 60 * 1000;

    this.inMemOtpStore.set(normalizedEmail, { otp, expiresAt, attempts: 0, purpose });

    if (purpose === 'login') {
      await emailService.sendForgotPasswordOtp(normalizedEmail, otp);
    } else {
      await emailService.sendRegistrationOtp(normalizedEmail, 'Partner', otp);
    }

    const isTestOrDev = process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'development';
    return {
      message: 'A new OTP code has been sent.',
      ...(isTestOrDev && { dev_otp: otp }),
    };
  }

  /**
   * Admin updates partner profile & syncs with Google Sheets
   */
  async updatePartnerAdmin(identifier: string, updateData: any): Promise<IPartner> {
    const Partner = getPartnerModel();
    const orConditions: any[] = [
      { partnerId: identifier },
      { email: identifier.toLowerCase().trim() },
    ];
    if (mongoose.Types.ObjectId.isValid(identifier)) {
      orConditions.push({ _id: identifier });
    }

    const partner = await Partner.findOne({
      $or: orConditions,
      isDeleted: false,
    });

    if (!partner) {
      throw new NotFoundException(`Partner ${identifier} not found`);
    }

    if (updateData.name || updateData.full_name) partner.name = updateData.name || updateData.full_name;
    if (updateData.phone) partner.phone = updateData.phone;
    if (updateData.college) partner.collegeName = updateData.college;
    if (updateData.current_address || updateData.address) partner.address = updateData.current_address || updateData.address;
    if (updateData.delivery_mode || updateData.transportMode) {
      const mode = updateData.delivery_mode || updateData.transportMode;
      partner.transportMode = mode === 'walk' || mode === 'walking' ? 'walk' : 'cycle';
    }
    if (updateData.verification_status) {
      if (updateData.verification_status === 'approved') partner.kycStatus = 'verified';
      else if (updateData.verification_status === 'rejected') partner.kycStatus = 'rejected';
      partner.approvalStatus = updateData.verification_status;
    }
    if (updateData.rejection_reason) partner.rejectionReason = updateData.rejection_reason;

    await partner.save();

    // Async sync update to Google Sheets
    googleIntegrationService
      .syncPartnerKycToSheet({
        partnerId: partner.partnerId,
        name: partner.name,
        gender: partner.gender || 'other',
        phone: partner.phone,
        email: partner.email,
        address: partner.address || 'N/A',
        collegeName: partner.collegeName || 'N/A',
        aadharCardPhotoUrl: partner.aadharCardPhotoUrl || 'N/A',
        panCardPhotoUrl: partner.panCardPhotoUrl || 'N/A',
        liveCapturePhotoUrl: partner.liveCapturePhotoUrl || 'N/A',
        kycStatus: partner.kycStatus,
        approvalStatus: partner.approvalStatus || 'APPROVED',
      })
      .catch((err: any) => logger.warn(`Failed to sync partner update to Google Sheets: ${err.message}`));

    return partner;
  }

  /**
   * Admin suspend partner
   */
  async suspendPartner(identifier: string, reason = 'Administrative suspension'): Promise<IPartner> {
    const Partner = getPartnerModel();
    const orConditions: any[] = [
      { partnerId: identifier },
      { email: identifier.toLowerCase().trim() },
    ];
    if (mongoose.Types.ObjectId.isValid(identifier)) {
      orConditions.push({ _id: identifier });
    }

    const partner = await Partner.findOne({
      $or: orConditions,
      isDeleted: false,
    });

    if (!partner) {
      throw new NotFoundException(`Partner ${identifier} not found`);
    }

    partner.isOnline = false;
    partner.approvalStatus = 'rejected';
    partner.rejectionReason = reason;
    await partner.save();

    partnerWsDispatcher.sendToPartner(partner.partnerId, 'SYSTEM_ALERT', {
      message: `Your partner account has been suspended: ${reason}`,
      isSuspended: true,
    });

    return partner;
  }

  /**
   * Admin reactivate partner
   */
  async reactivatePartner(identifier: string): Promise<IPartner> {
    const Partner = getPartnerModel();
    const orConditions: any[] = [
      { partnerId: identifier },
      { email: identifier.toLowerCase().trim() },
    ];
    if (mongoose.Types.ObjectId.isValid(identifier)) {
      orConditions.push({ _id: identifier });
    }

    const partner = await Partner.findOne({
      $or: orConditions,
      isDeleted: false,
    });

    if (!partner) {
      throw new NotFoundException(`Partner ${identifier} not found`);
    }

    partner.approvalStatus = 'approved';
    partner.kycStatus = 'verified';
    partner.rejectionReason = undefined;
    await partner.save();

    return partner;
  }
}

export const partnerAuthService = new PartnerAuthService();

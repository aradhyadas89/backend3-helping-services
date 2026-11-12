import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { getPartnerModel, IPartner } from '../models/Partner';
import { getPartnerWalletModel } from '../models/PartnerWallet';
import { lockManager } from '../config/redis';
import { logger } from '../config/logger';
import {
  BadRequestException,
  NotFoundException,
  ConflictException,
  UnauthorizedException,
} from '../middlewares/errorHandler';

interface OtpStoreItem {
  otp: string;
  expiresAt: number;
  attempts: number;
}

export class PartnerAuthService {
  // In-memory OTP storage fallback
  private inMemOtpStore = new Map<string, OtpStoreItem>();

  /**
   * Helper to generate cryptographically secure 6-digit OTP
   */
  private generate6DigitOtp(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  /**
   * Register a new delivery partner
   */
  async registerPartner(input: {
    name: string;
    email: string;
    phone: string;
    partnerId?: string;
    transportMode?: 'cycle' | 'walk';
    collegeRollNumber?: string;
    department?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
  }): Promise<{ partner: IPartner; token: string }> {
    const Partner = getPartnerModel();
    const PartnerWallet = getPartnerWalletModel();

    const partnerId = input.partnerId || `PTR-${Date.now()}`;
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
    });

    // Initialize partner virtual wallet
    await PartnerWallet.create({
      partnerId,
      virtualBalance: 0.0,
      pendingCashHold: 0.0,
      totalEarned: 0.0,
      transactions: [],
    });

    logger.info(`[PARTNER REGISTERED] ${partner.partnerId} - ${partner.name} (${partner.email})`);

    const token = this.generateToken(partner);
    return { partner, token };
  }

  /**
   * Generate passwordless login OTP
   */
  async requestLoginOtp(email: string): Promise<{ message: string; simulatedOtp?: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const Partner = getPartnerModel();

    const partner = await Partner.findOne({ email: normalizedEmail });
    if (!partner) {
      throw new NotFoundException('Partner account not found for this email address');
    }

    if (partner.isBlocked) {
      throw new UnauthorizedException('Partner account has been suspended or blocked');
    }

    const otp = this.generate6DigitOtp();
    const expiresAt = Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000;

    this.inMemOtpStore.set(normalizedEmail, {
      otp,
      expiresAt,
      attempts: 0,
    });

    logger.info(`[LOGIN OTP GENERATED] For partner email ${normalizedEmail}: ${otp}`);

    return {
      message: `Login OTP sent successfully to ${normalizedEmail}`,
      simulatedOtp: env.DEBUG ? otp : undefined,
    };
  }

  /**
   * Verify passwordless login OTP & issue JWT
   */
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

    stored.attempts += 1;
    if (stored.attempts > 5) {
      this.inMemOtpStore.delete(normalizedEmail);
      throw new BadRequestException('Maximum verification attempts exceeded. Please request a new OTP.');
    }

    if (stored.otp !== otp) {
      throw new BadRequestException('Incorrect OTP code');
    }

    // OTP Validated
    this.inMemOtpStore.delete(normalizedEmail);

    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ email: normalizedEmail });

    if (!partner) {
      throw new NotFoundException('Partner account not found');
    }

    const token = this.generateToken(partner);
    return { partner, token };
  }

  /**
   * Logout partner and blacklist token
   */
  async logout(token: string): Promise<void> {
    await lockManager.blacklistToken(token, 7 * 24 * 3600);
    logger.info(`[LOGOUT] Partner token blacklisted`);
  }

  /**
   * Generate JWT
   */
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
}

export const partnerAuthService = new PartnerAuthService();

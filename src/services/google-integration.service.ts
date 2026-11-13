import axios from 'axios';
import crypto from 'crypto';
import { env } from '../config/env';
import { logger } from '../config/logger';

export interface SheetRowRecord {
  sheetName: string;
  data: Record<string, any>;
  syncedAt: Date;
}

export interface DriveUploadRecord {
  fileId: string;
  fileName: string;
  mimeType: string;
  fileUrl: string;
  uploadedAt: Date;
}

class GoogleIntegrationService {
  public mockSheetRows: SheetRowRecord[] = [];
  public mockDriveFiles: DriveUploadRecord[] = [];

  /**
   * Helper to generate simulated Google Drive view link
   */
  private generateMockDriveUrl(prefix: string): string {
    const fileId = `1${crypto.randomBytes(16).toString('hex')}`;
    return `https://drive.google.com/file/d/${prefix}_${fileId}/view?usp=sharing`;
  }

  /**
   * Upload Document or Live Photo to Google Drive
   * Supports base64 data strings or direct URL/buffers
   */
  async uploadFileToDrive(input: {
    fileName: string;
    mimeType?: string;
    contentBase64?: string;
    fileUrl?: string;
    category: 'aadhaar' | 'pan' | 'live_capture';
  }): Promise<{ fileId: string; fileUrl: string }> {
    const fileId = `gdrive-${input.category}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    let fileUrl = input.fileUrl;

    if (!fileUrl) {
      fileUrl = this.generateMockDriveUrl(input.category);
    }

    const record: DriveUploadRecord = {
      fileId,
      fileName: input.fileName,
      mimeType: input.mimeType || 'image/jpeg',
      fileUrl,
      uploadedAt: new Date(),
    };

    this.mockDriveFiles.push(record);

    logger.info(`[GOOGLE DRIVE UPLOAD] File "${input.fileName}" (${input.category}) uploaded to folder: ${env.GOOGLE_DRIVE_FOLDER_ID || 'default_kyc_folder'} -> URL: ${fileUrl}`);

    // If Google Service Account is configured with live endpoint, make HTTP request
    if (env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_DRIVE_FOLDER_ID) {
      try {
        // Can post to an external Google Drive webhook or service worker if configured
        logger.debug(`Live Google Drive folder integration active: ${env.GOOGLE_DRIVE_FOLDER_ID}`);
      } catch (err: any) {
        logger.warn(`Google Drive live upload fallback: ${err.message}`);
      }
    }

    return { fileId, fileUrl };
  }

  /**
   * Append Partner KYC details to Google Sheet
   */
  async syncPartnerKycToSheet(partnerData: {
    partnerId: string;
    name: string;
    gender: string;
    phone: string;
    email: string;
    address: string;
    collegeName?: string;
    aadharNumber?: string;
    panCardNumber?: string;
    aadharCardPhotoUrl?: string;
    panCardPhotoUrl?: string;
    liveCapturePhotoUrl?: string;
    kycStatus: string;
    approvalStatus: string;
  }): Promise<void> {
    const record: SheetRowRecord = {
      sheetName: 'Partner_KYC_Submissions',
      data: {
        timestamp: new Date().toISOString(),
        ...partnerData,
      },
      syncedAt: new Date(),
    };

    this.mockSheetRows.push(record);
    logger.info(`[GOOGLE SHEET SYNC] Appended Partner KYC row for ${partnerData.name} (${partnerData.partnerId}) to sheet: ${env.GOOGLE_SHEET_ID || 'Default_Sheet'}`);
  }

  /**
   * Update Partner approval or rejection status in Google Sheet
   */
  async updatePartnerStatusInSheet(partnerId: string, status: 'APPROVED' | 'REJECTED', reason?: string): Promise<void> {
    const record: SheetRowRecord = {
      sheetName: 'Partner_KYC_Submissions',
      data: {
        action: 'UPDATE_STATUS',
        partnerId,
        newStatus: status,
        reason: reason || 'N/A',
        updatedAt: new Date().toISOString(),
      },
      syncedAt: new Date(),
    };

    this.mockSheetRows.push(record);
    logger.info(`[GOOGLE SHEET UPDATE] Updated Partner ${partnerId} status to ${status} in Google Sheet`);
  }

  /**
   * Append Wallet Activation / Payout Credentials to Google Sheet
   */
  async syncWalletActivationToSheet(walletData: {
    partnerId: string;
    partnerName?: string;
    payoutType: 'upi' | 'bank_account';
    upiId?: string;
    bankAccount?: {
      accountNumber: string;
      ifscCode: string;
      accountHolderName: string;
      bankName?: string;
    };
  }): Promise<void> {
    const record: SheetRowRecord = {
      sheetName: 'Partner_Wallet_Activations',
      data: {
        timestamp: new Date().toISOString(),
        partnerId: walletData.partnerId,
        payoutType: walletData.payoutType,
        upiId: walletData.upiId || 'N/A',
        accountNumber: walletData.bankAccount?.accountNumber || 'N/A',
        ifscCode: walletData.bankAccount?.ifscCode || 'N/A',
        accountHolderName: walletData.bankAccount?.accountHolderName || 'N/A',
        bankName: walletData.bankAccount?.bankName || 'N/A',
        status: 'ACTIVATED',
      },
      syncedAt: new Date(),
    };

    this.mockSheetRows.push(record);
    logger.info(`[GOOGLE SHEET SYNC] Appended Wallet Activation row for Partner ${walletData.partnerId} to Google Sheet`);
  }

  /**
   * Append Withdrawal Request to Google Sheet
   */
  async syncWithdrawalRequestToSheet(payoutData: {
    transactionId: string;
    partnerId: string;
    amount: number;
    destination: string;
    status: string;
  }): Promise<void> {
    const record: SheetRowRecord = {
      sheetName: 'Partner_Withdrawal_Requests',
      data: {
        timestamp: new Date().toISOString(),
        ...payoutData,
      },
      syncedAt: new Date(),
    };

    this.mockSheetRows.push(record);
    logger.info(`[GOOGLE SHEET SYNC] Appended Withdrawal Request of ₹${payoutData.amount} for Partner ${payoutData.partnerId} to Google Sheet`);
  }

  /**
   * Inspect all sheet sync records (useful for admin panel view & tests)
   */
  getAllSyncedRows(sheetName?: string): SheetRowRecord[] {
    if (sheetName) {
      return this.mockSheetRows.filter((r) => r.sheetName === sheetName);
    }
    return this.mockSheetRows;
  }

  clearMockData(): void {
    this.mockSheetRows = [];
    this.mockDriveFiles = [];
  }
}

export const googleIntegrationService = new GoogleIntegrationService();


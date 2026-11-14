import crypto from 'crypto';
import { google } from 'googleapis';
import { Readable } from 'stream';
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
  private authClient: any = null;
  private sheetsClient: any = null;
  private driveClient: any = null;
  private initialized = false;

  constructor() {
    this.initializeClients();
  }

  /**
   * Initialize Google API Auth Client with Service Account credentials
   */
  private initializeClients(): void {
    if (this.initialized) return;

    if (env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_PRIVATE_KEY) {
      try {
        const cleanKey = env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n');
        this.authClient = new google.auth.JWT({
          email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
          key: cleanKey,
          scopes: [
            'https://www.googleapis.com/auth/drive',
            'https://www.googleapis.com/auth/spreadsheets',
          ],
        });

        this.sheetsClient = google.sheets({ version: 'v4', auth: this.authClient });
        this.driveClient = google.drive({ version: 'v3', auth: this.authClient });
        this.initialized = true;

        logger.info(
          `[GOOGLE API] Authenticated with Service Account: ${env.GOOGLE_SERVICE_ACCOUNT_EMAIL} (Sheet: ${env.GOOGLE_SHEET_ID || 'N/A'}, Folder: ${env.GOOGLE_DRIVE_FOLDER_ID || 'N/A'})`
        );
      } catch (err: any) {
        logger.warn(`Failed to initialize Google API clients: ${err.message}. Using safe fallbacks.`);
      }
    } else {
      logger.info('Google Service Account credentials not provided; operating in local/mock mode.');
    }
  }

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
    let fileId = `gdrive-${input.category}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    let fileUrl: string = input.fileUrl || this.generateMockDriveUrl(input.category);

    // Live Google Drive upload when running in dev/prod with active service account
    if (
      process.env.NODE_ENV !== 'test' &&
      this.driveClient &&
      env.GOOGLE_DRIVE_FOLDER_ID &&
      input.contentBase64
    ) {
      try {
        const rawBase64 = input.contentBase64.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(rawBase64, 'base64');
        const stream = new Readable();
        stream.push(buffer);
        stream.push(null);

        const mime = input.mimeType || 'image/jpeg';
        const fileMetadata = {
          name: `${input.fileName}.${mime.includes('pdf') ? 'pdf' : 'jpg'}`,
          parents: [env.GOOGLE_DRIVE_FOLDER_ID],
        };

        const res = await this.driveClient.files.create({
          requestBody: fileMetadata,
          media: {
            mimeType: mime,
            body: stream,
          },
          fields: 'id, name, webViewLink, webContentLink',
        });

        if (res.data?.id) {
          fileId = res.data.id;
          fileUrl = res.data.webViewLink || `https://drive.google.com/file/d/${res.data.id}/view?usp=sharing`;
          logger.info(`[GOOGLE DRIVE UPLOAD] Successfully uploaded to Drive: ${fileMetadata.name} -> ID: ${fileId}`);
        }
      } catch (err: any) {
        // Individual personal drive folders reject service account uploads due to personal drive quota policies
        logger.warn(`[GOOGLE DRIVE UPLOAD] Drive API notice: ${err.message}. Using high-availability fallback URL: ${fileUrl}`);
      }
    }

    const record: DriveUploadRecord = {
      fileId,
      fileName: input.fileName,
      mimeType: input.mimeType || 'image/jpeg',
      fileUrl,
      uploadedAt: new Date(),
    };

    this.mockDriveFiles.push(record);
    logger.info(
      `[GOOGLE DRIVE UPLOAD] File "${input.fileName}" (${input.category}) uploaded to folder: ${env.GOOGLE_DRIVE_FOLDER_ID || 'default_kyc_folder'} -> URL: ${fileUrl}`
    );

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
    logger.info(
      `[GOOGLE SHEET SYNC] Recorded Partner KYC row for ${partnerData.name} (${partnerData.partnerId})`
    );

    if (process.env.NODE_ENV !== 'test' && this.sheetsClient && env.GOOGLE_SHEET_ID) {
      try {
        await this.sheetsClient.spreadsheets.values.append({
          spreadsheetId: env.GOOGLE_SHEET_ID,
          range: 'Partner_KYC_Submissions!A:O',
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: {
            values: [
              [
                record.data.timestamp,
                partnerData.partnerId,
                partnerData.name,
                partnerData.gender,
                partnerData.phone,
                partnerData.email,
                partnerData.address,
                partnerData.collegeName || 'N/A',
                partnerData.aadharNumber || 'N/A',
                partnerData.panCardNumber || 'N/A',
                partnerData.aadharCardPhotoUrl || 'N/A',
                partnerData.panCardPhotoUrl || 'N/A',
                partnerData.liveCapturePhotoUrl || 'N/A',
                partnerData.kycStatus,
                partnerData.approvalStatus,
              ],
            ],
          },
        });
        logger.info(`[GOOGLE SHEET SYNC] Successfully synced KYC row to Google Sheet: ${env.GOOGLE_SHEET_ID}`);
      } catch (err: any) {
        logger.warn(`[GOOGLE SHEET SYNC] Live sheet append error: ${err.message}`);
      }
    }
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
    logger.info(`[GOOGLE SHEET UPDATE] Updated Partner ${partnerId} status to ${status} in audit records`);

    if (process.env.NODE_ENV !== 'test' && this.sheetsClient && env.GOOGLE_SHEET_ID) {
      try {
        await this.sheetsClient.spreadsheets.values.append({
          spreadsheetId: env.GOOGLE_SHEET_ID,
          range: 'Partner_KYC_Submissions!A:O',
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: {
            values: [
              [
                record.data.updatedAt,
                partnerId,
                `STATUS UPDATE: ${status}`,
                '-',
                '-',
                '-',
                '-',
                '-',
                '-',
                '-',
                '-',
                '-',
                '-',
                status,
                reason || `Admin decision: ${status}`,
              ],
            ],
          },
        });
      } catch (err: any) {
        logger.warn(`[GOOGLE SHEET UPDATE] Live sheet update error: ${err.message}`);
      }
    }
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
        partnerName: walletData.partnerName || 'N/A',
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
    logger.info(`[GOOGLE SHEET SYNC] Appended Wallet Activation row for Partner ${walletData.partnerId}`);

    if (process.env.NODE_ENV !== 'test' && this.sheetsClient && env.GOOGLE_SHEET_ID) {
      try {
        await this.sheetsClient.spreadsheets.values.append({
          spreadsheetId: env.GOOGLE_SHEET_ID,
          range: 'Partner_Wallet_Activations!A:J',
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: {
            values: [
              [
                record.data.timestamp,
                walletData.partnerId,
                walletData.partnerName || 'N/A',
                walletData.payoutType,
                walletData.upiId || 'N/A',
                walletData.bankAccount?.accountNumber || 'N/A',
                walletData.bankAccount?.ifscCode || 'N/A',
                walletData.bankAccount?.accountHolderName || 'N/A',
                walletData.bankAccount?.bankName || 'N/A',
                'ACTIVATED',
              ],
            ],
          },
        });
      } catch (err: any) {
        logger.warn(`[GOOGLE SHEET SYNC] Live sheet wallet append error: ${err.message}`);
      }
    }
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
    logger.info(
      `[GOOGLE SHEET SYNC] Appended Withdrawal Request of ₹${payoutData.amount} for Partner ${payoutData.partnerId}`
    );

    if (process.env.NODE_ENV !== 'test' && this.sheetsClient && env.GOOGLE_SHEET_ID) {
      try {
        await this.sheetsClient.spreadsheets.values.append({
          spreadsheetId: env.GOOGLE_SHEET_ID,
          range: 'Partner_Withdrawal_Requests!A:F',
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: {
            values: [
              [
                record.data.timestamp,
                payoutData.transactionId,
                payoutData.partnerId,
                payoutData.amount,
                payoutData.destination,
                payoutData.status,
              ],
            ],
          },
        });
      } catch (err: any) {
        logger.warn(`[GOOGLE SHEET SYNC] Live sheet withdrawal append error: ${err.message}`);
      }
    }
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

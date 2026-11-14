import request from 'supertest';
import { app } from '../src/app';
import { googleIntegrationService } from '../src/services/google-integration.service';
import { emailService } from '../src/services/email.service';
import { getPartnerModel } from '../src/models/Partner';
import { getPartnerWalletModel } from '../src/models/PartnerWallet';
import { env } from '../src/config/env';

describe('Partner Complete KYC, Approval, Wallet & Telemetry Flow', () => {
  const adminSecretHeader = { 'x-admin-sub-backend-secret': env.ADMIN_SUB_BACKEND_SECRET };

  beforeEach(() => {
    emailService.clearMockInbox();
    googleIntegrationService.clearMockData();
  });

  const partnerApplicant = {
    name: 'Suresh Kumar',
    gender: 'male',
    phone: '9876543299',
    address: 'Room 401, Tagore Hostel, IIT Campus',
    email: 'suresh.kumar@campus.edu',
    aadharNumber: '123456789012',
    panCardNumber: 'ABCDE1234F',
    collegeName: 'Indian Institute of Technology',
    collegeRollNumber: 'ME-2026-44',
    department: 'Mechanical Engineering',
    aadharCardPhoto: 'data:image/jpeg;base64,mockAadhaarPhotoData',
    panCardPhoto: 'data:image/jpeg;base64,mockPanPhotoData',
    liveCapturePhoto: 'data:image/jpeg;base64,mockLiveSelfiePhotoData',
    transportMode: 'cycle',
    emergencyContactName: 'Ramesh Kumar',
    emergencyContactPhone: '9876543290',
  };

  it('should execute full KYC registration, email verification, and Google sync', async () => {
    // 1. Send Email Verification OTP
    const otpRes = await request(app)
      .post('/api/v1/auth/register/send-otp')
      .send({ name: partnerApplicant.name, email: partnerApplicant.email });

    expect(otpRes.status).toBe(200);
    expect(otpRes.body.success).toBe(true);

    const emailRecord = emailService.getLatestEmailFor(partnerApplicant.email);
    expect(emailRecord).toBeDefined();
    expect(emailRecord?.subject).toContain('Verification Code');

    const otpMatch = emailRecord?.text.match(/[0-9]{6}/);
    expect(otpMatch).toBeTruthy();
    const otp = otpMatch![0];

    // 2. Verify Email OTP
    const verifyOtpRes = await request(app)
      .post('/api/v1/auth/register/verify-email-otp')
      .send({ email: partnerApplicant.email, otp });

    expect(verifyOtpRes.status).toBe(200);
    expect(verifyOtpRes.body.data.emailVerified).toBe(true);

    // 3. Submit KYC Details with Photos
    const submitKycRes = await request(app)
      .post('/api/v1/auth/register/submit-kyc')
      .send(partnerApplicant);

    expect(submitKycRes.status).toBe(201);
    expect(submitKycRes.body.data.kycStatus).toBe('submitted');
    expect(submitKycRes.body.data.approvalStatus).toBe('pending');
    expect(submitKycRes.body.message).toContain('Thank you for joining us');

    // Verify Google Drive uploads were recorded
    expect(googleIntegrationService.mockDriveFiles.length).toBeGreaterThanOrEqual(3);

    // Verify Google Sheet sync occurred
    const sheetRows = googleIntegrationService.getAllSyncedRows('Partner_KYC_Submissions');
    expect(sheetRows.length).toBeGreaterThanOrEqual(1);
    expect(sheetRows[0].data.name).toBe(partnerApplicant.name);
    expect(sheetRows[0].data.aadharNumber).toBe(partnerApplicant.aadharNumber);

    // Verify Thank You email was dispatched
    const thankYouEmail = emailService.mockInbox.find((m) =>
      m.subject.includes('Thank you for joining')
    );
    expect(thankYouEmail).toBeDefined();
  });

  it('should allow admin to approve partner, generate 6-digit Pxxxxx ID, and log in', async () => {
    // Submit KYC first
    await request(app)
      .post('/api/v1/auth/register/send-otp')
      .send({ name: partnerApplicant.name, email: partnerApplicant.email });
    const otp = emailService.getLatestEmailFor(partnerApplicant.email)!.text.match(/[0-9]{6}/)![0];
    await request(app)
      .post('/api/v1/auth/register/verify-email-otp')
      .send({ email: partnerApplicant.email, otp });
    const submitRes = await request(app)
      .post('/api/v1/auth/register/submit-kyc')
      .send(partnerApplicant);
    const draftId = submitRes.body.data.draftId;

    // Login before approval must be rejected
    const earlyLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: partnerApplicant.email, password: 'AnyPassword123' });
    expect(earlyLogin.status).toBe(403);
    expect(earlyLogin.body.message).toContain('under review by admin');

    // Admin approves partner
    const approveRes = await request(app)
      .post(`/api/v1/admin/partners/${draftId}/approve`)
      .set(adminSecretHeader)
      .send({});

    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.partnerId).toMatch(/^P\d{5}$/); // e.g. P10001
    const officialPartnerId = approveRes.body.data.partnerId;
    const initialPassword = approveRes.body.data.temporaryPassword;
    expect(initialPassword).toBeDefined();

    // Verify Approval email was sent with ID and Password
    const credsEmail = emailService.mockInbox.find((m) =>
      m.subject.includes('Login Details Inside')
    );
    expect(credsEmail).toBeDefined();
    expect(credsEmail?.text).toContain(officialPartnerId);
    expect(credsEmail?.text).toContain(initialPassword);

    // Log in with 6-digit Partner ID
    const loginByIdRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: officialPartnerId, password: initialPassword });

    expect(loginByIdRes.status).toBe(200);
    expect(loginByIdRes.body.data.token).toBeDefined();
    expect(loginByIdRes.body.data.partner.partnerId).toBe(officialPartnerId);

    // Log in with Email
    const loginByEmailRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: partnerApplicant.email, password: initialPassword });

    expect(loginByEmailRes.status).toBe(200);
    expect(loginByEmailRes.body.data.token).toBeDefined();
  });

  it('should support forgot password using email OTP and password change', async () => {
    // Setup approved partner
    await request(app).post('/api/v1/auth/register/send-otp').send({ name: partnerApplicant.name, email: partnerApplicant.email });
    const otp = emailService.getLatestEmailFor(partnerApplicant.email)!.text.match(/[0-9]{6}/)![0];
    await request(app).post('/api/v1/auth/register/verify-email-otp').send({ email: partnerApplicant.email, otp });
    const submitRes = await request(app).post('/api/v1/auth/register/submit-kyc').send(partnerApplicant);
    const approveRes = await request(app)
      .post(`/api/v1/admin/partners/${submitRes.body.data.draftId}/approve`)
      .set(adminSecretHeader)
      .send({ initialPassword: 'OldPassword123' });

    const partnerId = approveRes.body.data.partnerId;

    // 1. Request forgot password OTP
    const forgotReqRes = await request(app)
      .post('/api/v1/auth/forgot-password/request-otp')
      .send({ email: partnerApplicant.email });

    expect(forgotReqRes.status).toBe(200);
    const resetOtp = emailService.getLatestEmailFor(partnerApplicant.email)!.text.match(/[0-9]{6}/)![0];

    // 2. Reset password using OTP
    const resetRes = await request(app)
      .post('/api/v1/auth/forgot-password/reset')
      .send({
        email: partnerApplicant.email,
        otp: resetOtp,
        newPassword: 'BrandNewPassword@2026',
      });

    expect(resetRes.status).toBe(200);

    // 3. Log in with new password
    const newLoginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: partnerId, password: 'BrandNewPassword@2026' });

    expect(newLoginRes.status).toBe(200);
    const token = newLoginRes.body.data.token;

    // 4. Change password while logged in
    const changePassRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        oldPassword: 'BrandNewPassword@2026',
        newPassword: 'EvenNewerPassword#99',
      });

    expect(changePassRes.status).toBe(200);

    // 5. Delete account
    const deleteRes = await request(app)
      .delete('/api/v1/auth/delete-account')
      .set('Authorization', `Bearer ${token}`);

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.message).toContain('deleted');
  });

  it('should track app open telemetry, offline/online state, and battery percentage', async () => {
    // Setup approved partner
    await request(app).post('/api/v1/auth/register/send-otp').send({ name: partnerApplicant.name, email: partnerApplicant.email });
    const otp = emailService.getLatestEmailFor(partnerApplicant.email)!.text.match(/[0-9]{6}/)![0];
    await request(app).post('/api/v1/auth/register/verify-email-otp').send({ email: partnerApplicant.email, otp });
    const submitRes = await request(app).post('/api/v1/auth/register/submit-kyc').send(partnerApplicant);
    const approveRes = await request(app)
      .post(`/api/v1/admin/partners/${submitRes.body.data.draftId}/approve`)
      .set(adminSecretHeader)
      .send({ initialPassword: 'Password123' });

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: approveRes.body.data.partnerId, password: 'Password123' });
    const token = loginRes.body.data.token;

    // App opened while offline with 88% battery
    const appOpenRes = await request(app)
      .post('/api/v1/partner/app-event')
      .set('Authorization', `Bearer ${token}`)
      .send({
        eventType: 'app_open',
        batteryPercentage: 88,
        isCharging: false,
        isOnline: false,
        latitude: 28.5355,
        longitude: 77.391,
      });

    expect(appOpenRes.status).toBe(201);
    expect(appOpenRes.body.data.batteryPercentage).toBe(88);
    expect(appOpenRes.body.data.isOnline).toBe(false);

    // Fetch telemetry history
    const historyRes = await request(app)
      .get('/api/v1/partner/telemetry-history')
      .set('Authorization', `Bearer ${token}`);

    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it('should handle first-time wallet activation, minimum ₹100 withdrawal, and admin settlement', async () => {
    // Setup approved partner
    await request(app).post('/api/v1/auth/register/send-otp').send({ name: partnerApplicant.name, email: partnerApplicant.email });
    const otp = emailService.getLatestEmailFor(partnerApplicant.email)!.text.match(/[0-9]{6}/)![0];
    await request(app).post('/api/v1/auth/register/verify-email-otp').send({ email: partnerApplicant.email, otp });
    const submitRes = await request(app).post('/api/v1/auth/register/submit-kyc').send(partnerApplicant);
    const approveRes = await request(app)
      .post(`/api/v1/admin/partners/${submitRes.body.data.draftId}/approve`)
      .set(adminSecretHeader)
      .send({ initialPassword: 'Password123' });

    const partnerId = approveRes.body.data.partnerId;
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: partnerId, password: 'Password123' });
    const token = loginRes.body.data.token;

    // 1. Initial wallet view shows activation required
    const initialWallet = await request(app)
      .get('/api/v1/partner/wallet')
      .set('Authorization', `Bearer ${token}`);

    expect(initialWallet.status).toBe(200);
    expect(initialWallet.body.data.isActivated).toBe(false);
    expect(initialWallet.body.data.activationMessage).toBeDefined();

    // 2. Activate wallet with Bank Details
    const activateRes = await request(app)
      .post('/api/v1/partner/wallet/activate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        payoutType: 'bank_account',
        bankAccount: {
          accountNumber: '12345678901234',
          ifscCode: 'HDFC0001234',
          accountHolderName: 'Suresh Kumar',
          bankName: 'HDFC Bank',
        },
      });

    expect(activateRes.status).toBe(200);
    expect(activateRes.body.data.isActivated).toBe(true);

    // Verify Google Sheet sync for wallet activation
    const walletSheetRows = googleIntegrationService.getAllSyncedRows('Partner_Wallet_Activations');
    expect(walletSheetRows.length).toBeGreaterThanOrEqual(1);
    expect(walletSheetRows[0].data.partnerId).toBe(partnerId);

    // 3. Inject earnings: online and offline
    const PartnerWallet = getPartnerWalletModel();
    await PartnerWallet.findOneAndUpdate(
      { partnerId },
      {
        $inc: {
          virtualBalance: 500,
          onlineEarnings: 300,
          offlineEarnings: 200,
          combinedTotalEarnings: 500,
        },
      }
    );

    // Check separate online and offline earnings
    const updatedWallet = await request(app)
      .get('/api/v1/partner/wallet')
      .set('Authorization', `Bearer ${token}`);

    expect(updatedWallet.body.data.onlineEarnings).toBe(300);
    expect(updatedWallet.body.data.offlineEarnings).toBe(200);
    expect(updatedWallet.body.data.combinedTotalEarnings).toBe(500);
    expect(updatedWallet.body.data.virtualBalance).toBe(500);

    // 4. Withdrawal under ₹100 must be rejected
    const underMinWithdrawal = await request(app)
      .post('/api/v1/partner/wallet/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 50 });

    expect(underMinWithdrawal.status).toBe(400);
    expect(JSON.stringify(underMinWithdrawal.body)).toContain('100');

    // 5. Withdrawal of ₹200 (valid >= ₹100)
    const validWithdrawal = await request(app)
      .post('/api/v1/partner/wallet/withdraw')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 200 });

    expect(validWithdrawal.status).toBe(200);
    expect(validWithdrawal.body.data.remainingVirtualBalance).toBe(300);
    expect(validWithdrawal.body.data.pendingWithdrawal).toBe(200);
    const txId = validWithdrawal.body.data.transactionId;

    // 6. Admin approves payout
    const approvePayoutRes = await request(app)
      .post(`/api/v1/admin/payouts/${txId}/approve`)
      .set(adminSecretHeader)
      .send({ transactionReference: 'BANK-UTR-99887766' });

    expect(approvePayoutRes.status).toBe(200);

    // Check final wallet: pending cleared, virtual balance remains ₹300
    const finalWallet = await request(app)
      .get('/api/v1/partner/wallet')
      .set('Authorization', `Bearer ${token}`);

    expect(finalWallet.body.data.pendingWithdrawal).toBe(0);
    expect(finalWallet.body.data.virtualBalance).toBe(300);
  });
});

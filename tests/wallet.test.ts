import request from 'supertest';
import { app } from '../src/app';
import { partnerWalletService } from '../src/services/partner-wallet.service';

describe('Partner Virtual Wallet & Ledger API', () => {
  let partnerToken: string;
  const partnerId = 'PTR-WALLET-001';

  beforeEach(async () => {
    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        partnerId,
        name: 'Vikas Rao',
        email: 'vikas.rao@example.com',
        phone: '9876543230',
        transportMode: 'cycle',
      });

    partnerToken = regRes.body.data.token;
  });

  it('should retrieve wallet and check 5:1 ratio status', async () => {
    const walletRes = await request(app)
      .get('/api/v1/partner/wallet')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(walletRes.status).toBe(200);
    expect(walletRes.body.data.partnerId).toBe(partnerId);
    expect(walletRes.body.data.virtualBalance).toBe(0);

    const ratioRes = await request(app)
      .get('/api/v1/partner/wallet/ratio-status')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(ratioRes.status).toBe(200);
    expect(ratioRes.body.data.eligibleForOffline).toBe(true);
  });

  it('should update payout credentials and request withdrawal', async () => {
    // 1. Credit wallet with test earnings
    await partnerWalletService.creditDeliveryFee('ORD-MOCK-1', partnerId, 150);

    // 2. Set UPI ID
    const payoutRes = await request(app)
      .put('/api/v1/partner/wallet/payout-details')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ payoutUpiId: 'vikas.rao@okhdfcbank' });

    expect(payoutRes.status).toBe(200);
    expect(payoutRes.body.data.payoutUpiId).toBe('vikas.rao@okhdfcbank');

    // 3. Request withdrawal of ₹100
    const withdrawRes = await request(app)
      .post('/api/v1/partner/wallet/withdraw')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ amount: 100 });

    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.data.remainingVirtualBalance).toBe(50);
  });

  it('should reconcile physical cash deposit at campus kiosk', async () => {
    // Record cash collection
    await partnerWalletService.recordCashCollection('ORD-CASH-1', partnerId, 300);

    const reconcileRes = await request(app)
      .post('/api/v1/partner/wallet/reconcile-cash')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        amount: 300,
        kioskLocation: 'Campus Main Gate Kiosk A',
        receiptReference: 'RCPT-987654',
      });

    expect(reconcileRes.status).toBe(200);
    expect(reconcileRes.body.data.pendingCashHold).toBe(0);
  });
});


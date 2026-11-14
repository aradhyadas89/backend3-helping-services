import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app';
import { env } from '../src/config/env';
import { getPartnerModel } from '../src/models/Partner';
import { getOrderModel } from '../src/models/Order';
import { getPartnerWalletModel } from '../src/models/PartnerWallet';

describe('Partner Ecosystem Parity & Missing Endpoints Suite', () => {
  const testPartnerId = 'P10099';
  const testEmail = 'parity.partner@campus.edu';
  let partnerToken: string;

  beforeEach(async () => {
    const Partner = getPartnerModel();
    const PartnerWallet = getPartnerWalletModel();

    await Partner.create({
      partnerId: testPartnerId,
      name: 'Parity Test Partner',
      gender: 'male',
      phone: '+919988776655',
      email: testEmail,
      emailVerified: true,
      address: 'Hostel 4, Room 101',
      collegeName: 'Campus Institute',
      transportMode: 'cycle',
      kycStatus: 'verified',
      approvalStatus: 'approved',
      isOnline: true,
      latitude: 28.5355,
      longitude: 77.3910,
      currentLocation: {
        type: 'Point',
        coordinates: [77.3910, 28.5355],
      },
      batteryLevel: 90,
      tier: 'silver',
    });

    await PartnerWallet.create({
      partnerId: testPartnerId,
      isActivated: true,
      activationStatus: 'active',
      virtualBalance: 500,
      pendingWithdrawal: 0,
      pendingCashHold: 0,
      onlineEarnings: 450,
      offlineEarnings: 50,
      combinedTotalEarnings: 500,
      totalEarned: 500,
      payoutUpiId: 'parity@oksbi',
      transactions: [
        {
          transactionId: 'TXN-PARITY-01',
          type: 'credit',
          amount: 500,
          category: 'delivery_fee',
          status: 'completed',
          description: 'Seed test transaction',
          createdAt: new Date(),
        },
      ],
    });

    partnerToken = jwt.sign(
      {
        partnerId: testPartnerId,
        email: testEmail,
        name: 'Parity Test Partner',
        role: 'partner',
      },
      env.JWT_SECRET,
      { expiresIn: '1d' }
    );
  });

  it('1. should fetch partner profile with partner_profile format on GET /api/v1/partner/me and update on PUT /api/v1/partner/me', async () => {
    const resGet = await request(app)
      .get('/api/v1/partner/me')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(resGet.status).toBe(200);
    expect(resGet.body.success).toBe(true);
    expect(resGet.body.data.partner_profile).toBeDefined();
    expect(resGet.body.data.partner_profile.partner_id).toBe(testPartnerId);
    expect(resGet.body.data.partner_profile.verification_status).toBe('approved');

    const resPut = await request(app)
      .put('/api/v1/partner/me')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        delivery_mode: 'walking',
        current_address: 'Hostel 4, Room 202',
      });

    expect(resPut.status).toBe(200);
    expect(resPut.body.data.partner_profile.delivery_mode).toBe('walking');
  });

  it('2. should toggle online availability via PATCH /api/v1/partner/toggle-online', async () => {
    const res = await request(app)
      .patch('/api/v1/partner/toggle-online?is_online=false')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.partner_profile.is_online).toBe(false);

    const res2 = await request(app)
      .patch('/api/v1/partner/toggle-online')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ is_online: true });

    expect(res2.status).toBe(200);
    expect(res2.body.data.partner_profile.is_online).toBe(true);
  });

  it('3. should support resending OTP via POST /api/v1/auth/resend-otp', async () => {
    const res = await request(app)
      .post('/api/v1/auth/resend-otp')
      .send({ email: 'newapplicant@campus.edu', purpose: 'verification' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.dev_otp).toBeDefined();
  });

  it('4. should process print service document pickup & spec inspection', async () => {
    const Order = getOrderModel();
    const orderId = 'ORD-PRINT-TEST-01';

    await Order.create({
      orderId,
      orderType: 'print_service',
      userId: 'USR-PARITY-01',
      userName: 'Parity Customer',
      userEmail: 'cust@campus.edu',
      userPhone: '+919876543210',
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.3920, 28.5365],
      },
      latitude: 28.5365,
      longitude: 77.3920,
      deliveryAddress: 'Hostel 5 Gate',
      items: [
        {
          productId: 'PROD-PRINT-01',
          title: 'Color Lab Manual Print',
          price: 60,
          quantity: 1,
          subtotal: 60,
        },
      ],
      printDocument: {
        documentName: 'Lab_Report.pdf',
        fileUrl: '/static/print_documents/Lab_Report.pdf',
        numPages: 10,
        numCopies: 2,
        colorMode: 'color',
        paperSize: 'A4',
        isDoubleSided: true,
        bindingType: 'spiral',
      },
      subtotal: 60,
      deliveryFee: 15,
      totalAmount: 75,
      status: 'SEARCHING_PARTNER',
      assignedPartnerId: testPartnerId,
    });

    // Pickup document
    const resPickup = await request(app)
      .patch(`/api/v1/orders/${orderId}/pickup-document`)
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(resPickup.status).toBe(200);
    expect(resPickup.body.data.status).toBe('document_picked_up');

    // Document specs
    const resDoc = await request(app)
      .get(`/api/v1/orders/${orderId}/document`)
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(resDoc.status).toBe(200);
    expect(resDoc.body.data.document_name).toBe('Lab_Report.pdf');
    expect(resDoc.body.data.num_pages).toBe(10);
    expect(resDoc.body.data.binding_type).toBe('spiral');

    // Live location
    const resLive = await request(app)
      .get(`/api/v1/orders/${orderId}/live-location`)
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(resLive.status).toBe(200);
    expect(resLive.body.data.distance_between_km).toBeDefined();

    // Update status to out_for_delivery
    const resStatus = await request(app)
      .patch(`/api/v1/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ status: 'out_for_delivery' });

    expect(resStatus.status).toBe(200);
    expect(resStatus.body.data.status).toBe('DELIVERY_IN_PROGRESS');
  });

  it('5. should handle wallet withdrawal with on-the-fly UPI and fetch withdrawal history', async () => {
    const resWithdraw = await request(app)
      .post('/api/v1/wallet/partner/wallet/withdraw')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        amount: 200,
        payout_method: 'upi',
        upi_id: 'parity@oksbi',
      });

    expect(resWithdraw.status).toBe(200);
    expect(resWithdraw.body.data.amount).toBe(200);

    const resHistory = await request(app)
      .get('/api/v1/wallet/partner/wallet/withdrawals')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(resHistory.status).toBe(200);
    expect(resHistory.body.data.length).toBeGreaterThan(0);
    expect(resHistory.body.data[0].amount).toBe(200);
  });

  it('6. should allow admin to verify partner via PATCH /api/v1/admin/partners/:identifier/verify and force assign order', async () => {
    const Partner = getPartnerModel();
    const Order = getOrderModel();

    const pendingPartner = await Partner.create({
      partnerId: 'DRAFT-PEND-99',
      name: 'Pending Applicant',
      gender: 'male',
      phone: '+919111222333',
      email: 'applicant.pending@campus.edu',
      address: 'Hostel 1',
      collegeName: 'Campus College',
      transportMode: 'cycle',
      kycStatus: 'submitted',
      approvalStatus: 'pending',
      isOnline: true,
    });

    const resApprove = await request(app)
      .patch(`/api/v1/admin/partners/${pendingPartner._id}/verify`)
      .set('x-admin-secret', env.ADMIN_SUB_BACKEND_SECRET)
      .send({ status: 'approved' });

    expect(resApprove.status).toBe(200);
    expect(resApprove.body.data.partner_profile.verification_status).toBe('approved');
    expect(resApprove.body.data.partner_id).toMatch(/^P\d{5}$/);

    // Create an unassigned order
    const orderId = 'ORD-FORCE-ASSIGN-01';
    await Order.create({
      orderId,
      orderType: 'quick_commerce',
      userId: 'USR-001',
      userName: 'Student User',
      userEmail: 'student@campus.edu',
      userPhone: '+919876543210',
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.3910, 28.5355],
      },
      latitude: 28.5355,
      longitude: 77.3910,
      deliveryAddress: 'Hostel 2 Gate',
      items: [{ productId: 'P1', title: 'Chips', price: 30, quantity: 1, subtotal: 30 }],
      subtotal: 30,
      deliveryFee: 15,
      totalAmount: 45,
      status: 'SEARCHING_PARTNER',
      paymentMode: 'ONLINE',
    });

    const resAssign = await request(app)
      .post(`/api/v1/admin/orders/${orderId}/assign-partner`)
      .set('x-admin-secret', env.ADMIN_SUB_BACKEND_SECRET)
      .send({ partner_id: testPartnerId });

    expect(resAssign.status).toBe(200);
    expect(resAssign.body.data.assigned_partner_id).toBe(testPartnerId);
  });
});

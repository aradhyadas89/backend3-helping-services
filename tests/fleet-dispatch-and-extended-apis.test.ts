import request from 'supertest';
import { app } from '../src/app';
import { getPartnerModel } from '../src/models/Partner';
import { getOrderModel } from '../src/models/Order';
import { getPartnerWalletModel } from '../src/models/PartnerWallet';
import { getUserModel } from '../src/models/User';
import { getProductModel } from '../src/models/Product';
import { env } from '../src/config/env';
import jwt from 'jsonwebtoken';

describe('Fleet Dispatch, Order History & Extended Partner APIs', () => {
  const adminSecretHeader = { 'x-admin-sub-backend-secret': env.ADMIN_SUB_BACKEND_SECRET };
  const mockPartnerId = 'P10099';
  const mockToken = jwt.sign(
    { partnerId: mockPartnerId, role: 'partner', email: 'fleet.partner@campus.edu' },
    env.JWT_SECRET,
    { expiresIn: '1h' }
  );
  const partnerAuthHeader = { Authorization: `Bearer ${mockToken}` };

  beforeEach(async () => {
    const Partner = getPartnerModel();
    const Order = getOrderModel();
    const PartnerWallet = getPartnerWalletModel();
    const User = getUserModel();
    const Product = getProductModel();

    await Promise.all([
      Partner.deleteMany({}),
      Order.deleteMany({}),
      PartnerWallet.deleteMany({}),
      User.deleteMany({}),
      Product.deleteMany({}),
    ]);
  });

  it('1. should report accurate application status for onboarding partner', async () => {
    const Partner = getPartnerModel();
    await Partner.create({
      partnerId: 'DRAFT-APPLICANT-001',
      name: 'Rohan Sharma',
      email: 'rohan.sharma@campus.edu',
      phone: '9876500111',
      address: 'Hostel 3, Campus',
      kycStatus: 'submitted',
      approvalStatus: 'pending',
    });

    const res = await request(app)
      .get('/api/v1/auth/application-status')
      .query({ email: 'rohan.sharma@campus.edu' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.found).toBe(true);
    expect(res.body.data.approvalStatus).toBe('pending');
    expect(res.body.data.message).toContain('under review');
  });

  it('2. should find nearby eligible candidate partners within dispatch radius', async () => {
    const Partner = getPartnerModel();

    // Candidate 1: Online, nearby (500m), good battery -> Eligible
    await Partner.create({
      partnerId: mockPartnerId,
      name: 'Fleet Partner 1',
      email: 'fleet.partner@campus.edu',
      phone: '9876500222',
      address: 'Campus Gate 1',
      approvalStatus: 'approved',
      isOnline: true,
      latitude: 28.5355,
      longitude: 77.391,
      batteryLevel: 85,
      transportMode: 'cycle',
    });

    // Candidate 2: Far away (> 10km) -> Excluded by radius
    await Partner.create({
      partnerId: 'P10088',
      name: 'Far Partner',
      email: 'far.partner@campus.edu',
      phone: '9876500333',
      address: 'Outer Ring Road',
      approvalStatus: 'approved',
      isOnline: true,
      latitude: 28.7041,
      longitude: 77.1025,
      batteryLevel: 90,
      transportMode: 'cycle',
    });

    const res = await request(app)
      .get('/api/v1/partner/orders/nearby')
      .set(partnerAuthHeader)
      .query({ latitude: 28.538, longitude: 77.392, radiusMeters: 2500 });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBe(1);
    expect(res.body.data[0].partnerId).toBe(mockPartnerId);
    expect(res.body.data[0].isEligible).toBe(true);
  });

  it('3. should return detailed order view enriched from Core DB via CrossDatabaseBridge', async () => {
    const User = getUserModel();
    const Product = getProductModel();
    const Order = getOrderModel();
    const Partner = getPartnerModel();

    await Partner.create({
      partnerId: mockPartnerId,
      name: 'Fleet Partner 1',
      email: 'fleet.partner@campus.edu',
      phone: '9876500222',
      address: 'Campus Gate 1',
      approvalStatus: 'approved',
      isOnline: true,
    });

    // Seed Core DB (Database 1)
    await User.create({
      name: 'Ananya Verma',
      email: 'ananya@campus.edu',
      mobile: '9876540001',
      collegeName: 'IIT Delhi',
      isVerified: true,
    });

    await Product.create({
      productId: 'PROD-KIT-01',
      title: 'Lab Notebook & Pen Set',
      slug: 'lab-notebook-pen-set',
      category: 'stationery',
      sku: 'SKU-LAB-01',
      price: 150,
      pickupHubLocation: {
        coordinates: [77.3915, 28.536],
        address: 'Central Campus Stationery Hub, Ground Floor',
      },
    });

    // Seed Partner DB (Database 2)
    const order = await Order.create({
      orderId: 'ORD-ENRICH-001',
      userId: 'USER-ANANYA-01',
      userName: 'Ananya Verma',
      userEmail: 'ananya@campus.edu',
      userPhone: '9876540001',
      assignedPartnerId: mockPartnerId,
      subtotal: 150,
      deliveryFee: 25,
      totalAmount: 175,
      deliveryAddress: 'Hostel 7, Room 302',
      latitude: 28.5385,
      longitude: 77.394,
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.394, 28.5385],
      },
      status: 'PRODUCT_PICKED_UP',
      paymentMode: 'ONLINE',
      items: [{ productId: 'PROD-KIT-01', title: 'Lab Notebook & Pen Set', quantity: 1, price: 150, subtotal: 150 }],
    });

    const res = await request(app)
      .get(`/api/v1/partner/orders/${order.orderId}`)
      .set(partnerAuthHeader);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.order.orderId).toBe('ORD-ENRICH-001');
    expect(res.body.data.customerProfile?.name).toBe('Ananya Verma');
    expect(res.body.data.productCatalogItems[0]?.pickupHubLocation?.address).toContain('Stationery Hub');
  });

  it('4. should retrieve paginated order delivery history and total earnings', async () => {
    const Order = getOrderModel();
    const Partner = getPartnerModel();

    await Partner.create({
      partnerId: mockPartnerId,
      name: 'Fleet Partner 1',
      email: 'fleet.partner@campus.edu',
      phone: '9876500222',
      address: 'Campus Gate 1',
      approvalStatus: 'approved',
      isOnline: true,
    });

    await Order.create([
      {
        orderId: 'ORD-HIST-01',
        userId: 'USER-01',
        userName: 'Customer 1',
        userEmail: 'c1@campus.edu',
        userPhone: '9876500001',
        assignedPartnerId: mockPartnerId,
        subtotal: 200,
        deliveryFee: 30,
        totalAmount: 230,
        deliveryAddress: 'Hostel 1',
        latitude: 28.535,
        longitude: 77.391,
        deliveryLocation: {
          type: 'Point',
          coordinates: [77.391, 28.535],
        },
        status: 'DELIVERED',
        paymentMode: 'ONLINE',
        items: [{ productId: 'P1', title: 'Coffee', quantity: 2, price: 100, subtotal: 200 }],
      },
      {
        orderId: 'ORD-HIST-02',
        userId: 'USER-02',
        userName: 'Customer 2',
        userEmail: 'c2@campus.edu',
        userPhone: '9876500002',
        assignedPartnerId: mockPartnerId,
        subtotal: 100,
        deliveryFee: 20,
        totalAmount: 120,
        deliveryAddress: 'Hostel 2',
        latitude: 28.536,
        longitude: 77.392,
        deliveryLocation: {
          type: 'Point',
          coordinates: [77.392, 28.536],
        },
        status: 'DELIVERED',
        paymentMode: 'OFFLINE',
        items: [{ productId: 'P2', title: 'Notebook', quantity: 1, price: 100, subtotal: 100 }],
      },
    ]);

    const res = await request(app)
      .get('/api/v1/partner/orders/history')
      .set(partnerAuthHeader)
      .query({ page: 1, limit: 10 });

    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(2);
    expect(res.body.data.totalEarningsInPeriod).toBe(50); // 30 + 20
  });

  it('5. should retrieve paginated wallet transactions ledger', async () => {
    const PartnerWallet = getPartnerWalletModel();
    const Partner = getPartnerModel();

    await Partner.create({
      partnerId: mockPartnerId,
      name: 'Fleet Partner 1',
      email: 'fleet.partner@campus.edu',
      phone: '9876500222',
      address: 'Campus Gate 1',
      approvalStatus: 'approved',
      isOnline: true,
    });

    await PartnerWallet.create({
      partnerId: mockPartnerId,
      isActivated: true,
      virtualBalance: 250,
      onlineEarnings: 200,
      offlineEarnings: 50,
      transactions: [
        {
          transactionId: 'TXN-001',
          amount: 30,
          type: 'credit',
          category: 'delivery_fee',
          status: 'completed',
          description: 'Online delivery fee',
          createdAt: new Date(),
        },
        {
          transactionId: 'TXN-002',
          amount: 100,
          type: 'debit',
          category: 'payout_withdrawal',
          status: 'pending',
          description: 'Withdrawal to UPI',
          createdAt: new Date(),
        },
      ],
    });

    const res = await request(app)
      .get('/api/v1/partner/wallet/transactions')
      .set(partnerAuthHeader)
      .query({ page: 1, limit: 10 });

    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(2);
    expect(res.body.data.transactions[0].transactionId).toBe('TXN-002');
  });

  it('6. should allow admin to view live fleet telemetry map and broadcast order offers', async () => {
    const Partner = getPartnerModel();

    await Partner.create({
      partnerId: mockPartnerId,
      name: 'Active Duty Partner',
      email: 'fleet.partner@campus.edu',
      phone: '9876500444',
      approvalStatus: 'approved',
      isOnline: true,
      latitude: 28.5355,
      longitude: 77.391,
      batteryLevel: 92,
    });

    // 1. Live Fleet Map
    const mapRes = await request(app)
      .get('/api/v1/admin/fleet/live-map')
      .set(adminSecretHeader);

    expect(mapRes.status).toBe(200);
    expect(mapRes.body.data.totalOnline).toBe(1);
    expect(mapRes.body.data.fleet[0].partnerId).toBe(mockPartnerId);

    // 2. Broadcast Order
    const broadcastRes = await request(app)
      .post('/api/v1/admin/fleet/broadcast-order')
      .set(adminSecretHeader)
      .send({
        orderId: 'ORD-DISPATCH-99',
        latitude: 28.536,
        longitude: 77.3915,
        subtotal: 300,
        deliveryFee: 40,
        totalAmount: 340,
        deliveryAddress: 'Campus Library Gate',
        paymentMode: 'ONLINE',
      });

    expect(broadcastRes.status).toBe(200);
    expect(broadcastRes.body.data.eligibleCandidatesFound).toBeGreaterThanOrEqual(1);
    expect(broadcastRes.body.data.candidates[0].partnerId).toBe(mockPartnerId);
  });
});

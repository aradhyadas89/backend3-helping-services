import request from 'supertest';
import { app } from '../src/app';
import { getOrderModel } from '../src/models/Order';
import { getPartnerModel } from '../src/models/Partner';

describe('Partner Order Operations & Handshake API', () => {
  let partnerToken: string;
  const partnerId = 'PTR-ORDER-001';

  beforeEach(async () => {
    // Register test partner
    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        partnerId,
        name: 'Amit Patel',
        email: 'amit.patel@example.com',
        phone: '9876543220',
        transportMode: 'cycle',
      });

    partnerToken = regRes.body.data.token;

    // Toggle partner online with active GPS
    await request(app)
      .post('/api/v1/partner/duty/toggle')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        isOnline: true,
        latitude: 28.5355,
        longitude: 77.391,
      });
  });

  it('should list incoming order offers and accept with atomic lock', async () => {
    const Order = getOrderModel();
    const testOrder = await Order.create({
      orderId: 'ORD-TEST-101',
      userId: 'USR-900',
      userName: 'Campus Student',
      userEmail: 'student@campus.edu',
      userPhone: '9123456789',
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.392, 28.536],
      },
      latitude: 28.536,
      longitude: 77.392,
      deliveryAddress: 'Hostel 4, Room 302',
      items: [{ productId: 'PROD-1', title: 'Notebook', price: 50, quantity: 1, subtotal: 50 }],
      subtotal: 50,
      deliveryFee: 15,
      totalAmount: 65,
      status: 'SEARCHING_PARTNER',
      notifiedPartnerIds: [partnerId],
    });

    // 1. Fetch incoming offers
    const offersRes = await request(app)
      .get('/api/v1/partner/orders/incoming')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(offersRes.status).toBe(200);
    expect(offersRes.body.data.length).toBeGreaterThan(0);
    expect(offersRes.body.data[0].orderId).toBe(testOrder.orderId);

    // 2. Accept order
    const acceptRes = await request(app)
      .post(`/api/v1/partner/orders/${testOrder.orderId}/accept`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        latitude: 28.5355,
        longitude: 77.391,
      });

    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.assignedPartnerId).toBe(partnerId);
    expect(acceptRes.body.data.status).toBe('PAYMENT_PENDING');

    // 3. Attempting double acceptance must return 409 Conflict
    const doubleAccept = await request(app)
      .post(`/api/v1/partner/orders/${testOrder.orderId}/accept`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        latitude: 28.5355,
        longitude: 77.391,
      });

    expect(doubleAccept.status).toBe(409);
  });

  it('should handle full fulfillment cycle: Cash OTP -> Hub Pickup -> Delivery OTP', async () => {
    const Order = getOrderModel();
    const order = await Order.create({
      orderId: 'ORD-TEST-102',
      userId: 'USR-901',
      userName: 'Campus User 2',
      userEmail: 'user2@campus.edu',
      userPhone: '9123456788',
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.392, 28.536],
      },
      latitude: 28.536,
      longitude: 77.392,
      deliveryAddress: 'Library Block B',
      items: [{ productId: 'PROD-2', title: 'Scientific Calculator', price: 600, quantity: 1, subtotal: 600 }],
      subtotal: 600,
      deliveryFee: 15,
      totalAmount: 615,
      status: 'CASH_COLLECTION_IN_PROGRESS',
      paymentMode: 'OFFLINE',
      assignedPartnerId: partnerId,
      cashCollectionOtp: '123456',
    });

    // Mark active order on partner
    const Partner = getPartnerModel();
    await Partner.findOneAndUpdate({ partnerId }, { $set: { activeOrderId: order.orderId } });

    // Step A: Mark reached for cash collection
    const reachedRes = await request(app)
      .post(`/api/v1/partner/orders/${order.orderId}/reached`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ stage: 'cash' });

    expect(reachedRes.status).toBe(200);

    // Step B: Verify Cash Collection OTP
    const verifyCashRes = await request(app)
      .post(`/api/v1/partner/orders/${order.orderId}/verify-cash-otp`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ otp: '123456' });

    expect(verifyCashRes.status).toBe(200);
    expect(verifyCashRes.body.data.isCashCollected).toBe(true);
    expect(verifyCashRes.body.data.status).toBe('CASH_COLLECTED');

    // Step C: Confirm Product Pickup from Campus Hub
    const pickupRes = await request(app)
      .post(`/api/v1/partner/orders/${order.orderId}/confirm-pickup`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({});

    expect(pickupRes.status).toBe(200);
    expect(pickupRes.body.data.isProductPickedUp).toBe(true);
    expect(pickupRes.body.data.status).toBe('DELIVERY_IN_PROGRESS');

    const deliveryOtp = pickupRes.body.data.deliveryOtp;
    expect(deliveryOtp).toBeDefined();

    // Step D: Request Mercy Extension
    const mercyRes = await request(app)
      .post(`/api/v1/partner/orders/${order.orderId}/mercy-extension`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ stage: 'delivery', remainingDistanceMeters: 400 });

    expect(mercyRes.status).toBe(200);
    expect(mercyRes.body.data.grantedSeconds).toBeGreaterThanOrEqual(300);

    // Step E: Verify Delivery OTP
    const deliveryRes = await request(app)
      .post(`/api/v1/partner/orders/${order.orderId}/verify-delivery-otp`)
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ otp: deliveryOtp });

    expect(deliveryRes.status).toBe(200);
    expect(deliveryRes.body.data.status).toBe('DELIVERED');
  });
});


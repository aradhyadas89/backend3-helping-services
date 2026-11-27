import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app';
import { env } from '../src/config/env';
import { getPartnerModel } from '../src/models/Partner';
import { getOrderModel } from '../src/models/Order';

describe('Delivery Partner Live Ping & Health Probes Suite', () => {
  const testPartnerId = 'P10088';
  const testEmail = 'liveping.partner@campus.edu';
  let partnerToken: string;

  beforeEach(async () => {
    const Partner = getPartnerModel();

    await Partner.create({
      partnerId: testPartnerId,
      name: 'Live Ping Partner',
      gender: 'male',
      phone: '+919988776600',
      email: testEmail,
      emailVerified: true,
      address: 'Hostel 5, Block B',
      collegeName: 'Campus University',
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
      batteryLevel: 95,
      isCharging: false,
      tier: 'gold',
    });

    partnerToken = jwt.sign(
      {
        partnerId: testPartnerId,
        email: testEmail,
        name: 'Live Ping Partner',
        role: 'partner',
      },
      env.JWT_SECRET,
      { expiresIn: '1d' }
    );
  });

  it('1. should respond to top-level and health GET /ping and /live-ping probes', async () => {
    const resRoot = await request(app).get('/ping');
    expect(resRoot.status).toBe(200);
    expect(resRoot.body.success).toBe(true);
    expect(resRoot.body.message).toBe('pong');
    expect(resRoot.body.status).toBe('healthy');
    expect(resRoot.body.timestamp).toBeDefined();

    const resLivePing = await request(app).get('/live-ping');
    expect(resLivePing.status).toBe(200);
    expect(resLivePing.body.success).toBe(true);
    expect(resLivePing.body.message).toBe('pong');

    const resLive = await request(app).get('/live');
    expect(resLive.status).toBe(200);
    expect(resLive.body.success).toBe(true);

    const resApi = await request(app).get('/api/v1/ping');
    expect(resApi.status).toBe(200);
    expect(resApi.body.success).toBe(true);
    expect(resApi.body.message).toBe('pong');

    const resApiLivePing = await request(app).get('/api/v1/live-ping');
    expect(resApiLivePing.status).toBe(200);
    expect(resApiLivePing.body.success).toBe(true);

    const resHealth = await request(app).get('/api/v1/health/ping');
    expect(resHealth.status).toBe(200);
    expect(resHealth.body.success).toBe(true);
    expect(resHealth.body.message).toBe('pong');
    expect(resHealth.body.data.pong).toBe(true);

    const resHealthLivePing = await request(app).get('/api/v1/health/live-ping');
    expect(resHealthLivePing.status).toBe(200);
    expect(resHealthLivePing.body.success).toBe(true);
    expect(resHealthLivePing.body.data.pong).toBe(true);
  });

  it('2. should process POST /api/v1/partner/ping and update partner telemetry and coordinates', async () => {
    const pingPayload = {
      latitude: 28.5456,
      longitude: 77.1923,
      batteryLevel: 82,
      isCharging: true,
      speedMps: 4.5,
      heading: 180,
      appState: 'foreground',
      deviceOs: 'android_14',
    };

    const res = await request(app)
      .post('/api/v1/partner/ping')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send(pingPayload);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.partnerId).toBe(testPartnerId);
    expect(res.body.data.isOnline).toBe(true);
    expect(res.body.data.batteryLevel).toBe(82);
    expect(res.body.data.isCharging).toBe(true);
    expect(res.body.data.location.latitude).toBe(28.5456);
    expect(res.body.data.location.longitude).toBe(77.1923);
    expect(res.body.data.location.speedMps).toBe(4.5);
    expect(res.body.data.nearbyRingingOrdersCount).toBeDefined();

    // Verify Partner model in Database
    const Partner = getPartnerModel();
    const updated = await Partner.findOne({ partnerId: testPartnerId });
    expect(updated).not.toBeNull();
    expect(updated?.latitude).toBe(28.5456);
    expect(updated?.longitude).toBe(77.1923);
    expect(updated?.batteryLevel).toBe(82);
    expect(updated?.isCharging).toBe(true);
  });

  it('3. should process POST /api/v1/partner/live-ping with snake_case parameters', async () => {
    const res = await request(app)
      .post('/api/v1/partner/live-ping')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        latitude: 28.5499,
        longitude: 77.1988,
        battery_level: 68,
        is_charging: false,
        speed_mps: 5.2,
        app_state: 'background',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.partner_id).toBe(testPartnerId);
    expect(res.body.data.battery_level).toBe(68);
    expect(res.body.data.location.latitude).toBe(28.5499);
    expect(res.body.data.location.longitude).toBe(77.1988);
  });

  it('4. should process POST /api/v1/partner/heartbeat and PUT /api/v1/users/me/location', async () => {
    const resHeartbeat = await request(app)
      .post('/api/v1/partner/heartbeat')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        latitude: 28.5422,
        longitude: 77.1955,
        batteryLevel: 90,
      });

    expect(resHeartbeat.status).toBe(200);
    expect(resHeartbeat.body.success).toBe(true);

    const resUserLoc = await request(app)
      .put('/api/v1/users/me/location')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        latitude: 28.5425,
        longitude: 77.1958,
        address: 'Hostel 3 Main Entry Gate, Delhi',
      });

    expect(resUserLoc.status).toBe(200);
    expect(resUserLoc.body.success).toBe(true);
    expect(resUserLoc.body.data.location.address).toBe('Hostel 3 Main Entry Gate, Delhi');
    expect(resUserLoc.body.data.location.latitude).toBe(28.5425);
  });

  it('5. should discover active trip order when partner pings while on delivery', async () => {
    const Order = getOrderModel();
    const activeOrder = await Order.create({
      orderId: 'ORD-LIVE-PING-001',
      userId: 'USR-PING-TEST',
      userName: 'Ping Customer',
      userEmail: 'customer.ping@campus.edu',
      userPhone: '+919876543210',
      latitude: 28.5460,
      longitude: 77.1930,
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.1930, 28.5460],
      },
      deliveryAddress: 'Campus Library 2nd Floor',
      items: [
        {
          productId: 'PRD-PING-01',
          title: 'Campus Energy Drink',
          quantity: 2,
          price: 50,
          subtotal: 100,
        },
      ],
      subtotal: 100,
      deliveryFee: 20,
      totalAmount: 120,
      paymentMode: 'ONLINE',
      isPaid: true,
      status: 'DELIVERY_IN_PROGRESS',
      assignedPartnerId: testPartnerId,
      assignedPartnerName: 'Live Ping Partner',
      assignedPartnerPhone: '+919988776600',
      orderType: 'quick_commerce',
    });

    const res = await request(app)
      .post('/api/v1/partner/ping')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        latitude: 28.5458,
        longitude: 77.1928,
        batteryLevel: 75,
        activeOrderId: activeOrder.orderId,
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.activeOrderId).toBe(activeOrder.orderId);
    expect(res.body.data.active_order).not.toBeNull();
    expect(res.body.data.active_order.order_id).toBe(activeOrder.orderId);
    expect(res.body.data.active_order.status).toBe('DELIVERY_IN_PROGRESS');
  });

  it('6. should retrieve live ping status via GET /api/v1/partner/live-ping', async () => {
    const res = await request(app)
      .get('/api/v1/partner/live-ping')
      .set('Authorization', `Bearer ${partnerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.partnerId).toBe(testPartnerId);
    expect(res.body.data.isOnline).toBe(true);
    expect(res.body.data.location).toBeDefined();
    expect(res.body.data.serverTime).toBeDefined();
  });

  it('7. should accept heartbeat live ping without new coordinates using last known location', async () => {
    const res = await request(app)
      .post('/api/v1/partner/live-ping')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        batteryLevel: 60,
        isCharging: true,
        appState: 'foreground',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.partnerId).toBe(testPartnerId);
    expect(res.body.data.batteryLevel).toBe(60);
    expect(res.body.data.isCharging).toBe(true);
    expect(res.body.data.location.latitude).toBeDefined();
    expect(res.body.data.location.longitude).toBeDefined();
  });
});

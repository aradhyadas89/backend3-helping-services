import request from 'supertest';
import { app } from '../src/app';
import { connectDB, closeDB, getCoreDb, getPartnerDb, getDatabaseHealth } from '../src/config/database';
import { getUserModel } from '../src/models/User';
import { getProductModel } from '../src/models/Product';
import { getOrderModel } from '../src/models/Order';
import { getPartnerModel } from '../src/models/Partner';
import { crossDatabaseBridge } from '../src/services/cross-db-bridge.service';

describe('2 Interconnected Databases Architecture', () => {
  beforeAll(async () => {
    await connectDB();
  });

  afterAll(async () => {
    await closeDB();
  });

  it('should establish active connection handles for both Database 1 (Core) and Database 2 (Partner)', () => {
    const coreDb = getCoreDb();
    const partnerDb = getPartnerDb();

    expect(coreDb).toBeDefined();
    expect(partnerDb).toBeDefined();

    const health = getDatabaseHealth();
    expect(health.database1_core).toBeDefined();
    expect(health.database2_partner).toBeDefined();
    expect(health.isInterconnected).toBe(true);
  });

  it('should store and query master User and Product in Database 1 (Core DB)', async () => {
    const User = getUserModel();
    const Product = getProductModel();

    // 1. Create User in Database 1
    const testUser = await User.create({
      name: 'Rahul Sharma',
      email: 'rahul.sharma@campus.edu',
      mobile: '9876543299',
      collegeName: 'Delhi Technological University',
      role: 'user',
      isVerified: true,
    });
    expect(testUser._id).toBeDefined();
    expect(testUser.email).toBe('rahul.sharma@campus.edu');

    // 2. Create Product in Database 1
    const testProduct = await Product.create({
      productId: 'PROD-CAMPUS-NOTEBOOK-01',
      title: 'Classmate Spiral Notebook A4',
      slug: 'classmate-spiral-notebook-a4',
      sku: 'SKU-NOTEBOOK-DTU-01',
      price: 65,
      stock: 50,
      category: 'stationery',
      pickupHubLocation: {
        type: 'Point',
        coordinates: [77.118, 28.75],
        address: 'DTU Central Stationery Kiosk, Hub 3',
      },
    });
    expect(testProduct.productId).toBe('PROD-CAMPUS-NOTEBOOK-01');
  });

  it('should store operational Partner and Order in Database 2 (Partner Operations DB)', async () => {
    const Partner = getPartnerModel();
    const Order = getOrderModel();

    // 1. Create Partner in Database 2
    const partner = await Partner.create({
      partnerId: 'P10099',
      name: 'Vikas Kumar',
      gender: 'male',
      phone: '9876543290',
      address: 'Hostel 4, Room 102',
      email: 'vikas.partner@campus.edu',
      emailVerified: true,
      approvalStatus: 'approved',
      kycStatus: 'verified',
      isDeleted: false,
      isOnline: true,
      transportMode: 'cycle',
      tier: 'bronze',
    });
    expect(partner.partnerId).toBe('P10099');

    // 2. Create Order in Database 2 referencing User & Product from Database 1
    const order = await Order.create({
      orderId: 'ORD-INTERCONNECT-001',
      userId: 'rahul.sharma@campus.edu', // Reference to DB 1 User
      userName: 'Rahul Sharma',
      userEmail: 'rahul.sharma@campus.edu',
      userPhone: '9876543299',
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.119, 28.751],
      },
      latitude: 28.751,
      longitude: 77.119,
      deliveryAddress: 'Aryabhatta Hostel, Block B',
      items: [
        {
          productId: 'PROD-CAMPUS-NOTEBOOK-01', // Reference to DB 1 Product
          title: 'Classmate Spiral Notebook A4',
          price: 65,
          quantity: 2,
          subtotal: 130,
        },
      ],
      subtotal: 130,
      deliveryFee: 15,
      cancellationPenaltySurcharge: 0,
      totalAmount: 145,
      status: 'SEARCHING_PARTNER',
      isPaid: true,
    });
    expect(order.orderId).toBe('ORD-INTERCONNECT-001');
  });

  it('should hydrate Order from Database 2 with Customer and Pickup Hub data from Database 1 via CrossDatabaseBridge', async () => {
    const User = getUserModel();
    const Product = getProductModel();
    const Order = getOrderModel();

    // Seed Database 1 (Core)
    await User.create({
      name: 'Rahul Sharma',
      email: 'rahul.sharma@campus.edu',
      mobile: '9876543299',
      collegeName: 'Delhi Technological University',
      role: 'user',
      isVerified: true,
    });

    await Product.create({
      productId: 'PROD-CAMPUS-NOTEBOOK-01',
      title: 'Classmate Spiral Notebook A4',
      slug: 'classmate-spiral-notebook-a4',
      sku: 'SKU-NOTEBOOK-DTU-01',
      price: 65,
      stock: 50,
      category: 'stationery',
      pickupHubLocation: {
        type: 'Point',
        coordinates: [77.118, 28.75],
        address: 'DTU Central Stationery Kiosk, Hub 3',
      },
    });

    // Seed Database 2 (Partner Operations)
    await Order.create({
      orderId: 'ORD-INTERCONNECT-001',
      userId: 'rahul.sharma@campus.edu',
      userName: 'Rahul Sharma',
      userEmail: 'rahul.sharma@campus.edu',
      userPhone: '9876543299',
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.119, 28.751],
      },
      latitude: 28.751,
      longitude: 77.119,
      deliveryAddress: 'Aryabhatta Hostel, Block B',
      items: [
        {
          productId: 'PROD-CAMPUS-NOTEBOOK-01',
          title: 'Classmate Spiral Notebook A4',
          price: 65,
          quantity: 2,
          subtotal: 130,
        },
      ],
      subtotal: 130,
      deliveryFee: 15,
      cancellationPenaltySurcharge: 0,
      totalAmount: 145,
      status: 'SEARCHING_PARTNER',
      isPaid: true,
    });

    const enriched = await crossDatabaseBridge.getOrderWithCoreDetails('ORD-INTERCONNECT-001');

    expect(enriched).not.toBeNull();
    // Verified data from Database 2:
    expect(enriched?.order.orderId).toBe('ORD-INTERCONNECT-001');
    expect(enriched?.order.totalAmount).toBe(145);

    // Verified cross-database hydrated data from Database 1:
    expect(enriched?.customerProfile).toBeDefined();
    expect(enriched?.customerProfile?.name).toBe('Rahul Sharma');
    expect(enriched?.customerProfile?.collegeName).toBe('Delhi Technological University');
    expect(enriched?.customerProfile?.isVerified).toBe(true);

    expect(enriched?.productCatalogItems.length).toBe(1);
    expect(enriched?.productCatalogItems[0].productId).toBe('PROD-CAMPUS-NOTEBOOK-01');
    expect(enriched?.productCatalogItems[0].pickupHubLocation?.address).toContain('DTU Central Stationery Kiosk');
  });

  it('should expose both interconnected databases on /api/v1/health', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.databases).toBeDefined();
    expect(res.body.data.databases.interconnected).toBe(true);
    expect(res.body.data.databases.database1_core).toBeDefined();
    expect(res.body.data.databases.database2_partner).toBeDefined();
  });
});

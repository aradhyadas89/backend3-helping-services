import dotenv from 'dotenv';
dotenv.config();

import bcrypt from 'bcryptjs';
import { connectDB, closeDB } from '../src/config/database';
import { getPartnerModel } from '../src/models/Partner';
import { getPartnerWalletModel } from '../src/models/PartnerWallet';
import { getOrderModel } from '../src/models/Order';
import { getUserModel } from '../src/models/User';
import { getProductModel } from '../src/models/Product';

async function seedPartnerData() {
  console.log('Seeding Helping Services Partner Operations Database...');

  await connectDB();

  const Partner = getPartnerModel();
  const PartnerWallet = getPartnerWalletModel();
  const Order = getOrderModel();
  const User = getUserModel();
  const Product = getProductModel();

  // 1. Seed Core User & Product in Database 1
  const existingUser = await User.findOne({ email: 'student.customer@campus.edu' });
  if (!existingUser) {
    await User.create({
      name: 'Aditya Verma',
      email: 'student.customer@campus.edu',
      mobile: '9876543210',
      role: 'user',
      isVerified: true,
      collegeName: 'Campus Tech Institute',
      currentAddress: 'Hostel 3, Room 108',
    });
    console.log('Created Seed Customer User in Database 1 (Core DB)');
  }

  const existingProduct = await Product.findOne({ slug: 'engineering-notebook-pack' });
  if (!existingProduct) {
    await Product.create({
      productId: 'PROD-SEED-001',
      title: 'A4 Ruled Spiral Engineering Notebook (Pack of 3)',
      slug: 'engineering-notebook-pack',
      sku: 'SKU-NOTEBOOK-001',
      category: 'stationery',
      price: 180,
      stock: 50,
      pickupHubLocation: {
        type: 'Point',
        coordinates: [77.3915, 28.5360],
        address: 'Gate 2, North Gate Central Store',
      },
    });
    console.log('Created Seed Product with Hub in Database 1 (Core DB)');
  }

  // 2. Seed Verified Delivery Partner in Database 2
  const partnerId = 'P10001';
  let partner = await Partner.findOne({ partnerId });
  const hashedPassword = await bcrypt.hash('Partner@123', 10);

  if (!partner) {
    partner = await Partner.create({
      partnerId,
      name: 'Rohan Sharma',
      email: 'rohan.sharma.partner@gmail.com',
      phone: '+919123456789',
      gender: 'male',
      address: 'Hostel 2 Annex, Campus',
      collegeName: 'Campus Tech Institute',
      transportMode: 'cycle',
      kycStatus: 'verified',
      approvalStatus: 'approved',
      password: hashedPassword,
      isOnline: true,
      latitude: 28.5355,
      longitude: 77.3910,
      currentLocation: {
        type: 'Point',
        coordinates: [77.3910, 28.5355],
      },
      batteryLevel: 95,
      isCharging: false,
      tier: 'silver',
      totalTripsCompleted: 15,
      onlineDeliveriesCompleted: 14,
      offlineDeliveriesCompleted: 1,
    });
    console.log(`Created Seed Partner ${partnerId} (rohan.sharma.partner@gmail.com / Partner@123)`);
  }

  // 3. Seed Partner Wallet
  let wallet = await PartnerWallet.findOne({ partnerId });
  if (!wallet) {
    wallet = await PartnerWallet.create({
      partnerId,
      isActivated: true,
      activationStatus: 'active',
      virtualBalance: 450,
      pendingWithdrawal: 0,
      pendingCashHold: 0,
      onlineEarnings: 400,
      offlineEarnings: 50,
      combinedTotalEarnings: 450,
      totalEarned: 450,
      payoutUpiId: 'rohan@oksbi',
      transactions: [
        {
          transactionId: 'TXN-SEED-01',
          type: 'credit',
          amount: 40,
          category: 'delivery_fee',
          status: 'completed',
          description: 'Delivery earnings for order ORD-INITIAL-01',
          createdAt: new Date(),
        },
        {
          transactionId: 'TXN-SEED-02',
          type: 'credit',
          amount: 410,
          category: 'delivery_fee',
          status: 'completed',
          description: 'Accumulated delivery earnings',
          createdAt: new Date(),
        },
      ],
    });
    console.log(`Created Seed Wallet for ${partnerId} with Balance ₹450`);
  }

  // 4. Seed Pending Order Ready for Dispatch
  const orderId = 'ORD-CAMPUS-9901';
  const existingOrder = await Order.findOne({ orderId });
  if (!existingOrder) {
    await Order.create({
      orderId,
      orderType: 'quick_commerce',
      userId: 'USR-SEED-001',
      userName: 'Aditya Verma',
      userEmail: 'student.customer@campus.edu',
      userPhone: '+919876543210',
      deliveryLocation: {
        type: 'Point',
        coordinates: [77.3920, 28.5370],
      },
      latitude: 28.5370,
      longitude: 77.3920,
      deliveryAddress: 'Hostel 3, Room 108, Campus',
      items: [
        {
          productId: 'PROD-SEED-001',
          title: 'A4 Ruled Spiral Engineering Notebook (Pack of 3)',
          price: 180,
          quantity: 1,
          subtotal: 180,
        },
      ],
      subtotal: 180,
      deliveryFee: 15,
      totalAmount: 195,
      status: 'SEARCHING_PARTNER',
      paymentMode: 'ONLINE',
      isPaid: true,
      deliveryOtp: '782910',
    });
    console.log(`Created Dispatch-Ready Order ${orderId}`);
  }

  console.log('\nSeeding completed successfully! Ready for Partner testing.');
  await closeDB();
  process.exit(0);
}

seedPartnerData().catch((err) => {
  console.error('Seeding error:', err);
  process.exit(1);
});

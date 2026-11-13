import { getOrderModel, IOrder } from '../models/Order';
import { getUserModel, IUser } from '../models/User';
import { getProductModel, IProduct } from '../models/Product';
import { logger } from '../config/logger';

export interface IEnrichedTripOrder {
  order: IOrder;
  customerProfile?: {
    id: string;
    name: string;
    mobile: string;
    email: string;
    collegeName?: string;
    isVerified: boolean;
  } | null;
  productCatalogItems: Array<{
    productId: string;
    title: string;
    sku: string;
    price: number;
    pickupHubLocation?: {
      coordinates: [number, number];
      address: string;
    };
  }>;
}

/**
 * CrossDatabaseBridgeService
 * Orchestrates cross-database joins and referential hydration between:
 * - Database 1 (Core Platform DB): User & Product Catalog
 * - Database 2 (Partner Operations DB): Orders, Partners, Wallets & Telemetry
 */
export class CrossDatabaseBridgeService {
  /**
   * Hydrates an Order (from Database 2) with Customer profile & Pickup Hub product data (from Database 1)
   */
  async getOrderWithCoreDetails(orderId: string): Promise<IEnrichedTripOrder | null> {
    const Order = getOrderModel(); // Database 2
    const User = getUserModel();   // Database 1
    const Product = getProductModel(); // Database 1

    const order = await Order.findOne({ orderId });
    if (!order) {
      return null;
    }

    // Concurrent cross-database hydration
    const [customerUser, catalogProducts] = await Promise.all([
      // 1. Cross-DB lookup: Customer in Database 1
      User.findOne({
        $or: [{ _id: order.userId.match(/^[0-9a-fA-F]{24}$/) ? order.userId : null }, { email: order.userEmail }, { mobile: order.userPhone }],
      }).lean(),

      // 2. Cross-DB lookup: Products in Database 1
      Product.find({
        productId: { $in: order.items.map((i) => i.productId) },
      }).lean(),
    ]);

    const enrichedTrip: IEnrichedTripOrder = {
      order,
      customerProfile: customerUser
        ? {
            id: (customerUser as any)._id?.toString() || '',
            name: customerUser.name,
            mobile: customerUser.mobile,
            email: customerUser.email,
            collegeName: customerUser.collegeName,
            isVerified: customerUser.isVerified,
          }
        : null,
      productCatalogItems: (catalogProducts || []).map((p: any) => ({
        productId: p.productId,
        title: p.title,
        sku: p.sku,
        price: p.price,
        pickupHubLocation: p.pickupHubLocation
          ? {
              coordinates: p.pickupHubLocation.coordinates,
              address: p.pickupHubLocation.address,
            }
          : undefined,
      })),
    };

    logger.debug(`[CROSS-DB BRIDGE] Hydrated Order ${orderId} from Database 2 with Core DB 1 details`);
    return enrichedTrip;
  }

  /**
   * Verify customer status in Database 1 for delivery or cash OTP validations
   */
  async verifyCustomerIdentity(userEmailOrMobile: string): Promise<IUser | null> {
    const User = getUserModel(); // Database 1
    return User.findOne({
      $or: [{ email: userEmailOrMobile.toLowerCase() }, { mobile: userEmailOrMobile }],
    });
  }

  /**
   * Fetch live campus pickup hubs for catalog items from Database 1
   */
  async getPickupHubsForProducts(productIds: string[]): Promise<Map<string, IProduct>> {
    const Product = getProductModel(); // Database 1
    const products = await Product.find({ productId: { $in: productIds } });
    const map = new Map<string, IProduct>();
    products.forEach((p) => map.set(p.productId, p));
    return map;
  }
}

export const crossDatabaseBridge = new CrossDatabaseBridgeService();


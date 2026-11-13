export type TransportMode = 'cycle' | 'walk';

export type PartnerTier = 'bronze' | 'silver' | 'gold';

export type ShiftStatus = 'active' | 'break' | 'completed';

export type PayoutStatus = 'pending' | 'approved' | 'rejected' | 'processed';

export type HandshakeStage = 'cash' | 'delivery';

export type OrderStatus =
  | 'SEARCHING_PARTNER'
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'CASH_COLLECTION_IN_PROGRESS'
  | 'CASH_COLLECTED'
  | 'PRODUCT_PICKED_UP'
  | 'DELIVERY_IN_PROGRESS'
  | 'PARTNER_REACHED_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED_PAYMENT_TIMEOUT'
  | 'CANCELLED_SERVICE_UNAVAILABLE'
  | 'CANCELLED_BY_USER';

export type PaymentMode = 'ONLINE' | 'OFFLINE';

export interface PartnerAuthUser {
  partnerId: string;
  email: string;
  phone: string;
  name: string;
  role: 'partner' | 'admin';
  transportMode: TransportMode;
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}


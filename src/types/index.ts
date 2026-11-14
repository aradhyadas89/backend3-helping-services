export type TransportMode = 'cycle' | 'walk';

export type PartnerTier = 'bronze' | 'silver' | 'gold';

export type ShiftStatus = 'active' | 'break' | 'completed';

export type PayoutStatus = 'pending' | 'approved' | 'rejected' | 'processed';

export type HandshakeStage = 'cash' | 'delivery';

export type OrderType =
  | 'quick_commerce'
  | 'print_service'
  | 'assignment_service'
  | 'bucket_order';

export type OrderStatus =
  | 'SEARCHING_PARTNER'
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'CASH_COLLECTION_IN_PROGRESS'
  | 'CASH_COLLECTED'
  | 'PRODUCT_PICKED_UP'
  | 'DOCUMENT_PICKED_UP'
  | 'DELIVERY_IN_PROGRESS'
  | 'PARTNER_REACHED_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED_PAYMENT_TIMEOUT'
  | 'CANCELLED_SERVICE_UNAVAILABLE'
  | 'CANCELLED_BY_USER';

export type PaymentMode = 'ONLINE' | 'OFFLINE';

export interface PrintDocumentDetails {
  documentName: string;
  fileUrl: string;
  downloadUrl?: string;
  numPages?: number;
  numCopies?: number;
  colorMode?: 'black_and_white' | 'color';
  paperSize?: 'A4' | 'A3' | 'Letter';
  isDoubleSided?: boolean;
  bindingType?: 'none' | 'spiral' | 'staple' | 'hardcover';
  specialInstructions?: string;
}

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



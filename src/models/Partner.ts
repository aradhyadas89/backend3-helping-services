import { Document, Schema, Model } from 'mongoose';
import { getAnalyticsDb } from '../config/database';
import { TransportMode, PartnerTier } from '../types';

export interface IPartner extends Document {
  partnerId: string; // e.g. P10001 or DRAFT-xxxx
  name: string;
  gender: 'male' | 'female' | 'other';
  phone: string;
  address: string;
  email: string;
  emailVerified: boolean;
  passwordHash?: string;

  // KYC Identifiers & Campus Info
  aadharNumber?: string;
  panCardNumber?: string;
  collegeName?: string;
  collegeRollNumber?: string;
  department?: string;

  // KYC Documents & Verification Photos
  aadharCardPhotoUrl?: string;
  panCardPhotoUrl?: string;
  liveCapturePhotoUrl?: string;

  // Status & Lifecycle
  kycStatus: 'pending_email' | 'submitted' | 'verified' | 'rejected';
  approvalStatus: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  approvedAt?: Date;
  rejectedAt?: Date;
  isDeleted: boolean;
  deletedAt?: Date;

  // App & Device Telemetry Snapshot
  lastAppOpen?: Date;
  lastBatteryPercentage?: number;
  lastBatteryCharging?: boolean;
  appState?: 'foreground' | 'background' | 'closed';
  batteryLevel?: number;
  isCharging?: boolean;
  deviceOs?: string;

  // Operations & Dispatch
  isOnline: boolean;
  transportMode: TransportMode;
  tier: PartnerTier;
  currentLocation?: {
    type: 'Point';
    coordinates: [number, number]; // [longitude, latitude]
  };
  latitude?: number;
  longitude?: number;
  lastLocationUpdate?: Date;
  rating: number; // 1.0 to 5.0
  ratingCount: number;
  reputationScore: number; // 0 to 100, default 100
  mercyExtensionsUsedCount: number;
  unexcusedDelaysCount: number; // delays beyond mercy extension
  onlineOrdersCompleted: number; // 5:1 ratio tracker
  offlineOrdersCompleted: number; // 5:1 ratio tracker
  activeOrderId?: string | null;
  isBlocked: boolean;

  // Safety & Emergency
  emergencyContactName?: string;
  emergencyContactPhone?: string;

  createdAt: Date;
  updatedAt: Date;
}

const PointSchema = new Schema(
  {
    type: {
      type: String,
      enum: ['Point'],
      required: true,
    },
    coordinates: {
      type: [Number],
      required: true,
    },
  },
  { _id: false }
);

export const PartnerSchema = new Schema<IPartner>(
  {
    partnerId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    gender: {
      type: String,
      enum: ['male', 'female', 'other'],
      default: 'male',
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    address: {
      type: String,
      default: '',
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    passwordHash: {
      type: String,
      select: false, // Don't return password by default
    },
    aadharNumber: {
      type: String,
      trim: true,
    },
    panCardNumber: {
      type: String,
      trim: true,
      uppercase: true,
    },
    collegeName: {
      type: String,
      trim: true,
    },
    collegeRollNumber: {
      type: String,
      trim: true,
    },
    department: {
      type: String,
      trim: true,
    },
    aadharCardPhotoUrl: String,
    panCardPhotoUrl: String,
    liveCapturePhotoUrl: String,

    kycStatus: {
      type: String,
      enum: ['pending_email', 'submitted', 'verified', 'rejected'],
      default: 'pending_email',
      index: true,
    },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
      index: true,
    },
    rejectionReason: String,
    approvedAt: Date,
    rejectedAt: Date,
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: Date,

    lastAppOpen: Date,
    lastBatteryPercentage: Number,
    lastBatteryCharging: Boolean,
    appState: {
      type: String,
      enum: ['foreground', 'background', 'closed'],
      default: 'foreground',
    },
    batteryLevel: Number,
    isCharging: Boolean,
    deviceOs: String,

    isOnline: {
      type: Boolean,
      default: false,
      index: true,
    },
    transportMode: {
      type: String,
      enum: ['cycle', 'walk'],
      default: 'cycle',
    },
    tier: {
      type: String,
      enum: ['bronze', 'silver', 'gold'],
      default: 'bronze',
    },
    currentLocation: {
      type: PointSchema,
      required: false,
    },
    latitude: Number,
    longitude: Number,
    lastLocationUpdate: Date,
    rating: {
      type: Number,
      default: 5.0,
      min: 1.0,
      max: 5.0,
    },
    ratingCount: {
      type: Number,
      default: 0,
    },
    reputationScore: {
      type: Number,
      default: 100,
      min: 0,
      max: 100,
    },
    mercyExtensionsUsedCount: {
      type: Number,
      default: 0,
    },
    unexcusedDelaysCount: {
      type: Number,
      default: 0,
    },
    onlineOrdersCompleted: {
      type: Number,
      default: 0,
    },
    offlineOrdersCompleted: {
      type: Number,
      default: 0,
    },
    activeOrderId: {
      type: String,
      default: null,
    },
    isBlocked: {
      type: Boolean,
      default: false,
    },
    emergencyContactName: String,
    emergencyContactPhone: String,
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, any>) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        delete ret.passwordHash;
        return ret;
      },
    },
  }
);

PartnerSchema.index({ currentLocation: '2dsphere' }, { sparse: true });
PartnerSchema.index({ isOnline: 1, isBlocked: 1 });
PartnerSchema.index({ approvalStatus: 1, kycStatus: 1 });

export const getPartnerModel = (): Model<IPartner> => {
  const db = getAnalyticsDb();
  return db.models.Partner || db.model<IPartner>('Partner', PartnerSchema);
};

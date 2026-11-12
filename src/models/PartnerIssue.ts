import { Document, Schema, Model } from 'mongoose';
import { getAnalyticsDb } from '../config/database';

export type IssueType =
  | 'CUSTOMER_UNREACHABLE'
  | 'WRONG_ADDRESS'
  | 'ACCIDENT_BREAKDOWN'
  | 'ITEM_DAMAGED'
  | 'CAMPUS_GATE_CLOSED'
  | 'SOS_EMERGENCY'
  | 'OTHER';

export type IssueSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface IPartnerIssue extends Document {
  issueId: string;
  partnerId: string;
  orderId?: string;
  type: IssueType;
  severity: IssueSeverity;
  description: string;
  location?: {
    type: 'Point';
    coordinates: [number, number];
  };
  latitude?: number;
  longitude?: number;
  batteryLevel?: number;
  status: 'OPEN' | 'INVESTIGATING' | 'RESOLVED' | 'DISMISSED';
  resolvedBy?: string;
  resolutionNotes?: string;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  { _id: false }
);

export const PartnerIssueSchema = new Schema<IPartnerIssue>(
  {
    issueId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    partnerId: {
      type: String,
      required: true,
      index: true,
    },
    orderId: {
      type: String,
      index: true,
    },
    type: {
      type: String,
      enum: [
        'CUSTOMER_UNREACHABLE',
        'WRONG_ADDRESS',
        'ACCIDENT_BREAKDOWN',
        'ITEM_DAMAGED',
        'CAMPUS_GATE_CLOSED',
        'SOS_EMERGENCY',
        'OTHER',
      ],
      required: true,
    },
    severity: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'MEDIUM',
    },
    description: {
      type: String,
      required: true,
    },
    location: {
      type: PointSchema,
      required: false,
    },
    latitude: Number,
    longitude: Number,
    batteryLevel: Number,
    status: {
      type: String,
      enum: ['OPEN', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'],
      default: 'OPEN',
      index: true,
    },
    resolvedBy: String,
    resolutionNotes: String,
    resolvedAt: Date,
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, any>) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

PartnerIssueSchema.index({ partnerId: 1, createdAt: -1 });

export const getPartnerIssueModel = (): Model<IPartnerIssue> => {
  const db = getAnalyticsDb();
  return db.models.PartnerIssue || db.model<IPartnerIssue>('PartnerIssue', PartnerIssueSchema);
};

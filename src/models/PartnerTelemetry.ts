import { Document, Schema, Model } from 'mongoose';
import { getAnalyticsDb } from '../config/database';

export interface IPartnerTelemetry extends Document {
  partnerId: string;
  eventType: 'app_open' | 'app_background' | 'app_close' | 'location_ping' | 'duty_toggle';
  isOnline: boolean;
  batteryPercentage: number;
  isCharging?: boolean;
  appState: 'foreground' | 'background' | 'closed';
  latitude?: number;
  longitude?: number;
  location?: {
    type: 'Point';
    coordinates: [number, number];
  };
  deviceOs?: string;
  timestamp: Date;
  createdAt: Date;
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

export const PartnerTelemetrySchema = new Schema<IPartnerTelemetry>(
  {
    partnerId: {
      type: String,
      required: true,
      index: true,
    },
    eventType: {
      type: String,
      enum: ['app_open', 'app_background', 'app_close', 'location_ping', 'duty_toggle'],
      required: true,
      index: true,
    },
    isOnline: {
      type: Boolean,
      required: true,
    },
    batteryPercentage: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    isCharging: {
      type: Boolean,
      default: false,
    },
    appState: {
      type: String,
      enum: ['foreground', 'background', 'closed'],
      default: 'foreground',
    },
    latitude: Number,
    longitude: Number,
    location: {
      type: PointSchema,
      required: false,
    },
    deviceOs: String,
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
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

PartnerTelemetrySchema.index({ location: '2dsphere' }, { sparse: true });
PartnerTelemetrySchema.index({ partnerId: 1, timestamp: -1 });

export const getPartnerTelemetryModel = (): Model<IPartnerTelemetry> => {
  const db = getAnalyticsDb();
  return db.models.PartnerTelemetry || db.model<IPartnerTelemetry>('PartnerTelemetry', PartnerTelemetrySchema);
};

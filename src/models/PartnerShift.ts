import { Document, Schema, Model } from "mongoose";
import { getAnalyticsDb } from "../config/database";
import { ShiftStatus } from "../types";

export interface IShiftBreak {
  startTime: Date;
  endTime?: Date;
  reason?: string;
}

export interface IPartnerShift extends Document {
  shiftId: string;
  partnerId: string;
  startTime: Date;
  endTime?: Date;
  durationMinutes: number;
  status: ShiftStatus;
  startBatteryLevel?: number;
  endBatteryLevel?: number;
  totalTripsCompleted: number;
  totalEarningsEarned: number;
  startLocation?: {
    type: "Point";
    coordinates: [number, number];
  };
  endLocation?: {
    type: "Point";
    coordinates: [number, number];
  };
  breaks: IShiftBreak[];
  createdAt: Date;
  updatedAt: Date;
}

const ShiftBreakSchema = new Schema<IShiftBreak>(
  {
    startTime: { type: Date, required: true },
    endTime: { type: Date },
    reason: { type: String, default: "Rest / Meal Break" },
  },
  { _id: false },
);

const PointSchema = new Schema(
  {
    type: { type: String, enum: ["Point"], required: true },
    coordinates: { type: [Number], required: true },
  },
  { _id: false },
);

export const PartnerShiftSchema = new Schema<IPartnerShift>(
  {
    shiftId: {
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
    startTime: {
      type: Date,
      default: Date.now,
      required: true,
    },
    endTime: Date,
    durationMinutes: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ["active", "break", "completed"],
      default: "active",
      index: true,
    },
    startBatteryLevel: Number,
    endBatteryLevel: Number,
    totalTripsCompleted: {
      type: Number,
      default: 0,
    },
    totalEarningsEarned: {
      type: Number,
      default: 0,
    },
    startLocation: {
      type: PointSchema,
      required: false,
    },
    endLocation: {
      type: PointSchema,
      required: false,
    },
    breaks: {
      type: [ShiftBreakSchema],
      default: [],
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
  },
);

PartnerShiftSchema.index({ partnerId: 1, createdAt: -1 });

export const getPartnerShiftModel = (): Model<IPartnerShift> => {
  const db = getAnalyticsDb();
  return (
    db.models.PartnerShift ||
    db.model<IPartnerShift>("PartnerShift", PartnerShiftSchema)
  );
};

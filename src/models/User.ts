import { Document, Schema, Model } from 'mongoose';
import { getCoreDb } from '../config/database';

export type UserRole = 'user' | 'partner' | 'admin';
export type Gender = 'male' | 'female' | 'other';
export type CourseType = 'UG' | 'PG';

export interface IUser extends Document {
  name: string;
  email: string;
  mobile: string;
  dob?: Date;
  gender?: Gender;
  currentAddress?: string;
  permanentAddress?: string;
  collegeName?: string;
  role: UserRole;
  isVerified: boolean;
  isProfileComplete?: boolean;
  course?: CourseType;
  department?: string;
  lastLocation?: {
    type: 'Point';
    coordinates: [number, number]; // [longitude, latitude]
    latitude?: number;
    longitude?: number;
    accuracy?: number;
    updatedAt?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

export const UserSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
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
    mobile: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    dob: {
      type: Date,
    },
    gender: {
      type: String,
      enum: ['male', 'female', 'other'],
    },
    currentAddress: {
      type: String,
      trim: true,
    },
    permanentAddress: {
      type: String,
      trim: true,
    },
    collegeName: {
      type: String,
      trim: true,
    },
    role: {
      type: String,
      enum: ['user', 'partner', 'admin'],
      default: 'user',
      index: true,
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    isProfileComplete: {
      type: Boolean,
      default: false,
    },
    course: {
      type: String,
      enum: ['UG', 'PG'],
    },
    department: {
      type: String,
    },
    lastLocation: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number],
        default: [0, 0],
      },
      latitude: Number,
      longitude: Number,
      accuracy: Number,
      updatedAt: Date,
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

UserSchema.index({ 'lastLocation.coordinates': '2dsphere' }, { sparse: true });

/**
 * User model is registered under Database 1 (Core DB)
 */
export const getUserModel = (): Model<IUser> => {
  const db = getCoreDb();
  return db.models.User || db.model<IUser>('User', UserSchema);
};


import { Document, Schema, Model } from 'mongoose';
import { getCatalogDb } from '../config/database';

export interface IProduct extends Document {
  productId: string;
  title: string;
  slug: string;
  sku: string;
  price: number;
  stock: number;
  category: string;
  pickupHubLocation?: {
    type: 'Point';
    coordinates: [number, number];
    address: string;
  };
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const ProductSchema = new Schema<IProduct>(
  {
    productId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
    },
    slug: {
      type: String,
      required: true,
      index: true,
    },
    sku: {
      type: String,
      required: true,
      unique: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    stock: {
      type: Number,
      default: 0,
      min: 0,
    },
    category: {
      type: String,
      required: true,
      index: true,
    },
    pickupHubLocation: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: [Number],
      address: String,
    },
    isActive: {
      type: Boolean,
      default: true,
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

export const getProductModel = (): Model<IProduct> => {
  const db = getCatalogDb();
  return db.models.Product || db.model<IProduct>('Product', ProductSchema);
};


import { Document, Schema, Model } from "mongoose";
import { getPartnerDb } from "../config/database";

export interface IWalletTransaction {
  transactionId: string;
  orderId?: string;
  amount: number; // in ₹
  type: "credit" | "debit";
  category:
    | "delivery_fee_online"
    | "delivery_fee_offline"
    | "delivery_fee"
    | "bonus"
    | "penalty_deduction"
    | "cash_settlement"
    | "payout_withdrawal"
    | "payout_refund";
  status: "pending" | "completed" | "rejected";
  description: string;
  rejectionReason?: string;
  createdAt: Date;
}

export interface IPartnerWallet extends Document {
  partnerId: string;
  isActivated: boolean;
  activationStatus: "inactive" | "active";

  // Balances
  virtualBalance: number; // in ₹ (currently available for withdrawal)
  pendingWithdrawal: number; // in ₹ (amount in pending withdrawal request)
  pendingCashHold: number; // in ₹ (offline physical cash in hand)

  // Granular Earnings Breakdown
  onlineEarnings: number; // Earning from online prepaid orders
  offlineEarnings: number; // Earning from offline COD orders
  combinedTotalEarnings: number; // onlineEarnings + offlineEarnings
  totalEarned: number; // Lifetime cumulative

  // Bank & UPI Settlement Details
  payoutDetails?: {
    type: "upi" | "bank_account";
    upiId?: string;
    bankAccount?: {
      accountNumber: string;
      ifscCode: string;
      accountHolderName: string;
      bankName?: string;
    };
  };

  // Deprecated legacy fields for backwards compatibility
  payoutUpiId?: string;
  payoutBankAccount?: {
    accountNumber: string;
    ifscCode: string;
    accountHolderName: string;
    bankName?: string;
  };

  transactions: IWalletTransaction[];
  createdAt: Date;
  updatedAt: Date;
}

const WalletTransactionSchema = new Schema<IWalletTransaction>(
  {
    transactionId: {
      type: String,
      required: true,
    },
    orderId: {
      type: String,
    },
    amount: {
      type: Number,
      required: true,
    },
    type: {
      type: String,
      enum: ["credit", "debit"],
      required: true,
    },
    category: {
      type: String,
      enum: [
        "delivery_fee_online",
        "delivery_fee_offline",
        "delivery_fee",
        "bonus",
        "penalty_deduction",
        "cash_settlement",
        "payout_withdrawal",
        "payout_refund",
      ],
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "completed", "rejected"],
      default: "completed",
    },
    description: {
      type: String,
      required: true,
    },
    rejectionReason: String,
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false },
);

export const PartnerWalletSchema = new Schema<IPartnerWallet>(
  {
    partnerId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    isActivated: {
      type: Boolean,
      default: false,
      index: true,
    },
    activationStatus: {
      type: String,
      enum: ["inactive", "active"],
      default: "inactive",
    },
    virtualBalance: {
      type: Number,
      default: 0.0,
      min: 0,
    },
    pendingWithdrawal: {
      type: Number,
      default: 0.0,
      min: 0,
    },
    pendingCashHold: {
      type: Number,
      default: 0.0,
      min: 0,
    },
    onlineEarnings: {
      type: Number,
      default: 0.0,
      min: 0,
    },
    offlineEarnings: {
      type: Number,
      default: 0.0,
      min: 0,
    },
    combinedTotalEarnings: {
      type: Number,
      default: 0.0,
      min: 0,
    },
    totalEarned: {
      type: Number,
      default: 0.0,
      min: 0,
    },
    payoutDetails: {
      type: {
        type: String,
        enum: ["upi", "bank_account"],
      },
      upiId: String,
      bankAccount: {
        accountNumber: String,
        ifscCode: String,
        accountHolderName: String,
        bankName: String,
      },
    },
    payoutUpiId: String,
    payoutBankAccount: {
      accountNumber: String,
      ifscCode: String,
      accountHolderName: String,
      bankName: String,
    },
    transactions: {
      type: [WalletTransactionSchema],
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

export const getPartnerWalletModel = (): Model<IPartnerWallet> => {
  const db = getPartnerDb();
  return (
    db.models.PartnerWallet ||
    db.model<IPartnerWallet>("PartnerWallet", PartnerWalletSchema)
  );
};

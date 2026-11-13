import { z } from 'zod';

export const activateWalletSchema = z
  .object({
    payoutType: z.enum(['upi', 'bank_account'], {
      errorMap: () => ({ message: 'Payout type must be upi or bank_account' }),
    }),
    upiId: z
      .string()
      .regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/, 'Invalid UPI VPA address (e.g. name@okaxis)')
      .optional(),
    bankAccount: z
      .object({
        accountNumber: z.string().min(8).max(20).trim(),
        ifscCode: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid Indian IFSC code').trim(),
        accountHolderName: z.string().min(2).max(100).trim(),
        bankName: z.string().min(2).max(100).trim().optional(),
      })
      .optional(),
  })
  .refine(
    (data) => {
      if (data.payoutType === 'upi') return !!data.upiId;
      if (data.payoutType === 'bank_account') return !!data.bankAccount;
      return false;
    },
    {
      message: 'Must provide valid upiId when payoutType is upi, or bankAccount when payoutType is bank_account',
    }
  );

export const requestWithdrawalSchema = z.object({
  amount: z.number().min(100, 'Minimum withdrawal amount is ₹100').max(50000),
});

export const updatePayoutDetailsSchema = z
  .object({
    payoutUpiId: z
      .string()
      .regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/, 'Invalid UPI VPA address')
      .optional(),
    payoutBankAccount: z
      .object({
        accountNumber: z.string().min(8).max(20).trim(),
        ifscCode: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid Indian IFSC code').trim(),
        accountHolderName: z.string().min(2).max(100).trim(),
        bankName: z.string().min(2).max(100).trim().optional(),
      })
      .optional(),
  })
  .refine((data) => data.payoutUpiId || data.payoutBankAccount, {
    message: 'Must provide either payoutUpiId or payoutBankAccount',
  });

export const cashDepositReconciliationSchema = z.object({
  amount: z.number().min(10, 'Minimum settlement deposit is ₹10'),
  kioskLocation: z.string().min(3).trim(),
  receiptReference: z.string().min(3).trim(),
});

export const adminApprovePayoutSchema = z.object({
  transactionReference: z.string().optional(),
});

export const adminRejectPayoutSchema = z.object({
  reason: z.string().min(3, 'Rejection reason is required'),
});

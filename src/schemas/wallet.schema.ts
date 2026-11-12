import { z } from 'zod';

export const updatePayoutDetailsSchema = z.object({
  payoutUpiId: z
    .string()
    .regex(/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/, 'Invalid UPI VPA address')
    .optional(),
  payoutBankAccount: z
    .object({
      accountNumber: z.string().min(8).max(20).trim(),
      ifscCode: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid Indian IFSC code').trim(),
      accountHolderName: z.string().min(2).max(100).trim(),
    })
    .optional(),
}).refine(data => data.payoutUpiId || data.payoutBankAccount, {
  message: 'Must provide either payoutUpiId or payoutBankAccount',
});

export const requestWithdrawalSchema = z.object({
  amount: z.number().min(50, 'Minimum withdrawal amount is ₹50').max(10000),
  payoutUpiId: z.string().optional(),
});

export const cashDepositReconciliationSchema = z.object({
  amount: z.number().min(10, 'Minimum settlement deposit is ₹10'),
  kioskLocation: z.string().min(3).trim(),
  receiptReference: z.string().min(3).trim(),
});

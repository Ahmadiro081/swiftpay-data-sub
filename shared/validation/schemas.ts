import { z } from 'zod';
import { isValidNigerianPhone } from '../constants/vtu';

export const nigerianPhoneSchema = z
  .string()
  .trim()
  .min(10, 'Enter a valid 11-digit Nigerian phone number')
  .refine((val) => isValidNigerianPhone(val), {
    message: 'Enter a valid Nigerian number (e.g. 0803 123 4567)',
  });

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(3, 'Full name must be at least 3 characters'),
    email: z.string().trim().email('Enter a valid email address'),
    phone: nigerianPhoneSchema,
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Include at least one uppercase letter')
      .regex(/[0-9]/, 'Include at least one number'),
    confirmPassword: z.string(),
    accountType: z.enum(['customer', 'reseller']),
    referralCode: z.string().trim().max(24, 'Referral code is too long').optional(),
    acceptTerms: z.boolean().refine((v) => v === true, {
      message: 'Please accept the terms to continue',
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export type RegisterFormValues = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  identifier: z.string().trim().min(4, 'Enter your email address or Nigerian phone number'),
  password: z.string().min(6, 'Enter your password (min. 6 characters)'),
  rememberMe: z.boolean().optional(),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter the email address linked to your account'),
});

export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z
  .object({
    code: z.string().trim().length(6, 'Enter the 6-digit verification code'),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .regex(/[A-Z]/, 'Include at least one uppercase letter')
      .regex(/[0-9]/, 'Include at least one number'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export const airtimeSchema = z.object({
  network: z.enum(['MTN', 'Airtel', 'Glo', '9mobile']),
  phone: nigerianPhoneSchema,
  amount: z
    .number({ message: 'Enter a valid airtime amount' })
    .min(50, 'Minimum airtime purchase is ₦50')
    .max(50000, 'Maximum single airtime purchase is ₦50,000'),
  rechargeType: z.enum(['VTU', 'Share & Sell', 'Awuf4U Bonus']),
});

export type AirtimeFormValues = z.infer<typeof airtimeSchema>;

export const dataPurchaseSchema = z.object({
  network: z.enum(['MTN', 'Airtel', 'Glo', '9mobile']),
  phone: nigerianPhoneSchema,
  productId: z.string().trim().min(1, 'Select a data plan'),
});

export type DataPurchaseFormValues = z.infer<typeof dataPurchaseSchema>;

export const walletFundingSchema = z.object({
  amount: z
    .number({ message: 'Enter a valid funding amount' })
    .min(200, 'Minimum wallet funding is ₦200')
    .max(2000000, 'Maximum single funding amount is ₦2,000,000'),
  method: z.enum(['Bank Transfer', 'Paystack']),
});

export type WalletFundingFormValues = z.infer<typeof walletFundingSchema>;

export const withdrawalRequestSchema = z.object({
  amount: z
    .number({ message: 'Enter a valid withdrawal amount' })
    .min(1000, 'Minimum withdrawal is ₦1,000')
    .max(5000000, 'Maximum single withdrawal is ₦5,000,000'),
  bankName: z.string().trim().min(2, 'Select a bank'),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'Enter a valid 10-digit NUBAN account number'),
});

export type WithdrawalRequestFormValues = z.infer<typeof withdrawalRequestSchema>;

export const supportTicketSchema = z.object({
  category: z.enum([
    'Failed Transaction',
    'Delayed Delivery',
    'Wallet Funding',
    'Account & Verification',
    'Reseller & API',
    'General Enquiry',
  ]),
  transactionRef: z.string().trim().max(40).optional(),
  subject: z.string().trim().min(5, 'Enter a clear subject (min. 5 characters)'),
  description: z.string().trim().min(15, 'Describe the issue in at least 15 characters'),
  attachmentName: z.string().optional(),
});

export type SupportTicketFormValues = z.infer<typeof supportTicketSchema>;

export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(3, 'Full name must be at least 3 characters'),
  phone: nigerianPhoneSchema,
  state: z.string().trim().min(2, 'Select your state'),
  businessName: z.string().trim().max(80).optional(),
});

export type ProfileUpdateFormValues = z.infer<typeof profileUpdateSchema>;

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(6, 'Enter your current password'),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .regex(/[A-Z]/, 'Include at least one uppercase letter')
      .regex(/[0-9]/, 'Include at least one number'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    path: ['confirmPassword'],
    message: 'New passwords do not match',
  });

export type PasswordChangeFormValues = z.infer<typeof passwordChangeSchema>;

export const contactFormSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name'),
  email: z.string().trim().email('Enter a valid email address'),
  phone: nigerianPhoneSchema,
  topic: z.string().trim().min(2, 'Select an inquiry topic'),
  message: z.string().trim().min(12, 'Please enter at least 12 characters'),
});

export type ContactFormValues = z.infer<typeof contactFormSchema>;

export const adminAdjustmentSchema = z.object({
  userId: z.string().min(1, 'Select a user account'),
  type: z.enum(['Credit', 'Debit']),
  amount: z
    .number({ message: 'Enter a valid adjustment amount' })
    .min(100, 'Minimum adjustment is ₦100')
    .max(5000000, 'Maximum adjustment is ₦5,000,000'),
  reason: z.string().trim().min(10, 'Provide a clear audit reason (min. 10 characters)'),
});

export type AdminAdjustmentFormValues = z.infer<typeof adminAdjustmentSchema>;

export const resellerCustomerSchema = z.object({
  fullName: z.string().trim().min(3, 'Enter customer full name'),
  phone: nigerianPhoneSchema,
  email: z.string().trim().email('Enter a valid email').optional().or(z.literal('')),
  preferredNetwork: z.enum(['MTN', 'Airtel', 'Glo', '9mobile']),
});

export type ResellerCustomerFormValues = z.infer<typeof resellerCustomerSchema>;

import { z } from 'zod';
import {
  EMAIL_CODE_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_SCHOOL_LENGTH,
  MAX_TEACHER_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  MIN_TEACHER_NAME_LENGTH,
  RESET_TOKEN_LENGTH,
} from '../constants';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(MAX_EMAIL_LENGTH, 'This email is too long.')
  .pipe(z.email('Enter a valid email address.'));

export const teacherNameSchema = z
  .string()
  .trim()
  .min(MIN_TEACHER_NAME_LENGTH, 'Enter your full name.')
  .max(MAX_TEACHER_NAME_LENGTH, `Use ${MAX_TEACHER_NAME_LENGTH} characters or fewer.`);

/** A password being chosen. The API also checks it against the breached-password list. */
export const newPasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(MAX_PASSWORD_LENGTH, `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`);

/** A password being checked: only bounded, so a wrong one fails as INVALID_CREDENTIALS. */
export const existingPasswordSchema = z
  .string()
  .min(1, 'Enter your password.')
  .max(MAX_PASSWORD_LENGTH, `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`);

export const signUpSchema = z.strictObject({
  name: teacherNameSchema,
  email: emailSchema,
  password: newPasswordSchema,
  school: z
    .string()
    .trim()
    .max(MAX_SCHOOL_LENGTH, `Use ${MAX_SCHOOL_LENGTH} characters or fewer.`)
    .transform((value) => value || undefined)
    .optional(),
  acceptTerms: z.literal(true, 'Accept the terms to continue.'),
});
export type SignUpInput = z.infer<typeof signUpSchema>;

export const signInSchema = z.strictObject({
  email: emailSchema,
  password: existingPasswordSchema,
  keepSignedIn: z.boolean(),
});
export type SignInInput = z.infer<typeof signInSchema>;

export const verifyEmailSchema = z.strictObject({
  code: z
    .string()
    .regex(
      new RegExp(`^[0-9]{${EMAIL_CODE_LENGTH}}$`),
      `Enter the ${EMAIL_CODE_LENGTH}-digit code.`,
    ),
});
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

export const forgotPasswordSchema = z.strictObject({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.strictObject({
  token: z
    .string()
    .regex(new RegExp(`^[A-Za-z0-9_-]{${RESET_TOKEN_LENGTH}}$`), 'This reset link is not valid.'),
  password: newPasswordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const changePasswordSchema = z.strictObject({
  currentPassword: existingPasswordSchema,
  newPassword: newPasswordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** GET /api/auth/google/start, linked from the sign-in and sign-up pages. */
export const googleStartQuerySchema = z.strictObject({
  // The API passes it through safeNextPath; this only bounds it.
  next: z.string().max(4096).optional(),
  keep: z.literal('1').optional(),
});
export type GoogleStartQuery = z.infer<typeof googleStartQuerySchema>;

/**
 * GET /api/auth/google/callback. Google adds parameters of its own (scope, authuser, prompt,
 * hd, iss), so unknown keys are dropped instead of refused.
 */
export const googleCallbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().max(128).optional(),
  error: z.string().max(256).optional(),
});
export type GoogleCallbackQuery = z.infer<typeof googleCallbackQuerySchema>;

import { z } from 'zod';
import { MAX_DISPLAY_TITLE_LENGTH, MAX_SCHOOL_LENGTH } from '../constants';
import type { Plan } from '../plans';
import { emailSchema, existingPasswordSchema, teacherNameSchema } from './auth';

export const themeSchema = z.enum(['light', 'dark', 'system']);
export type Theme = z.infer<typeof themeSchema>;

const planSchema = z.enum(['free'] satisfies Plan[]);

/** The signed-in teacher, as the API returns them. Strict, so private columns can't slip in. */
export const userSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  emailVerified: z.boolean(),
  name: z.string(),
  displayTitle: z.string().nullable(),
  school: z.string().nullable(),
  avatarUrl: z.url().nullable(),
  plan: planSchema,
  theme: themeSchema,
  notifyResultsReady: z.boolean(),
  notifyImportFinished: z.boolean(),
  notifyUsage80: z.boolean(),
  hasPassword: z.boolean(),
  /** When the password was last set; null without one. Shown as "Last changed 3 months ago". */
  passwordChangedAt: z.iso.datetime().nullable(),
  googleLinked: z.boolean(),
  /** The linked Google account's address ("Connected as …"); it may differ from `email`. */
  googleEmail: z.email().nullable(),
});
export type UserDTO = z.infer<typeof userSchema>;

/** Body of sign-up, sign-in and refresh. The refresh token travels only in its cookie. */
export const authResponseSchema = z.strictObject({
  accessToken: z.string().min(1),
  user: userSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

/** Body of a successful verify-email. The access token doesn't change. */
export const verifyEmailResponseSchema = z.strictObject({ user: userSchema });
export type VerifyEmailResponse = z.infer<typeof verifyEmailResponseSchema>;

/** Optional profile text: sending an empty string or null clears it. */
const clearableText = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength, `Use ${maxLength} characters or fewer.`)
    .transform((value) => value || null)
    .nullable();

export const updateUserSchema = z
  .strictObject({
    name: teacherNameSchema,
    displayTitle: clearableText(MAX_DISPLAY_TITLE_LENGTH),
    school: clearableText(MAX_SCHOOL_LENGTH),
    theme: themeSchema,
    notifyResultsReady: z.boolean(),
    notifyImportFinished: z.boolean(),
    notifyUsage80: z.boolean(),
  })
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to update.');
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** The API requires `password` when the account has one. */
export const deleteAccountSchema = z.strictObject({
  confirmEmail: emailSchema,
  password: existingPasswordSchema.optional(),
});
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

/** POST /api/auth/google/link: the page goes to Google at `url`. */
export const googleLinkResponseSchema = z.strictObject({ url: z.url() });
export type GoogleLinkResponse = z.infer<typeof googleLinkResponseSchema>;

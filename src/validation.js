import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';

/** Validates part of a request and answers 400 with the problems if it does not fit. */
export function validate(target, schema) {
  return zValidator(target, schema, (result, c) => {
    if (!result.success) {
      return c.json(
        {
          error: 'Invalid input',
          details: result.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400
      );
    }
  });
}

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const signupSchema = z.object({
  email,
  // bcrypt only reads the first 72 bytes, so longer passwords are rejected rather than cut short
  password: z.string().min(8, 'Password must be at least 8 characters').max(72),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(72),
});

export const shotSchema = z.object({
  x: z.number().int().min(0).max(9),
  y: z.number().int().min(0).max(9),
});

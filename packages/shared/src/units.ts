import { z } from 'zod';

/** Finite millimetre length inside a large-format machine envelope. */
export const positiveLengthMm = z.number().finite().positive().max(5_000);

/** Finite millimetre length that may be zero (for example a cone tip). */
export const nonNegativeLengthMm = z.number().finite().nonnegative().max(5_000);

/**
 * Identifier used for profiles, nodes, sessions, and jobs.
 * Letters, digits, and . _ : - after the first character.
 */
export const resourceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);

/** Relative S3 object key. No leading slash and no `..` segments. */
export const objectKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .regex(/^[A-Za-z0-9][A-Za-z0-9/._:-]*$/)
  .refine((key) => !key.split('/').includes('..') && !key.startsWith('/'), {
    message: 'Object key must be a relative key without parent segments',
  });

export const vec3MmSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite(),
  })
  .strict();

export const originMm = (): z.infer<typeof vec3MmSchema> => ({ x: 0, y: 0, z: 0 });

export type ResourceId = z.infer<typeof resourceIdSchema>;
export type ObjectKey = z.infer<typeof objectKeySchema>;
export type Vec3Mm = z.infer<typeof vec3MmSchema>;

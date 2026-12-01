import { z } from 'zod';

/** GET /api/predict response, also produced offline by packages/model. */
export const PredictionResult = z
  .object({
    /** Recommended grind setting, snapped to the machine's step. */
    setting: z.number(),
    /** Plausible interval [lo, hi] for the setting. */
    range: z.tuple([z.number(), z.number()]),
    /** 0 (pure guess) … 1 (dialled in). */
    confidence: z.number().min(0).max(1),
    /** Expected shot time in seconds at the target yield. */
    expectedTime: z.number().positive(),
    /** Short human-readable explanations, most important first. */
    reasons: z.array(z.string()),
  })
  .refine((p) => p.range[0] <= p.range[1], { message: 'range must be [lo, hi] with lo <= hi' });
export type PredictionResult = z.infer<typeof PredictionResult>;

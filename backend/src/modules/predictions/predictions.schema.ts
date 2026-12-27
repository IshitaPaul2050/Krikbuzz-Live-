import { z } from 'zod';

export const createPredictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(0).max(50),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;

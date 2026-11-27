import { z } from "zod";

export const trainingDepths = [100, 50, 30, 20] as const;
export const stackBbSchema = z.union([
  z.literal(100),
  z.literal(50),
  z.literal(30),
  z.literal(20),
]);
export type TrainingDepth = z.infer<typeof stackBbSchema>;
export const startingChips = (stackBb: TrainingDepth = 100) => stackBb * 100;

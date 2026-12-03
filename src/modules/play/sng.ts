import { z } from "zod";

export const sngHandSchema = z
  .object({
    version: z.literal("sng/1"),
    level: z.number().int().positive(),
    smallBlind: z.number().int().positive(),
    bigBlind: z.number().int().positive(),
    startingStacks: z.tuple([
      z.number().int().positive(),
      z.number().int().positive(),
    ]),
    priorWins: z.tuple([
      z.number().int().nonnegative(),
      z.number().int().nonnegative(),
    ]),
    previousHandId: z.string().uuid().optional(),
  })
  .strict();
export type SngHand = z.infer<typeof sngHandSchema>;
export type SngView = SngHand & {
  status: "playing" | "won" | "lost";
  wins: number[];
  handsPlayed: number;
};
// Real chips, with 100 chips = the initial big blind. Advance before hands 11, 21…
const blinds = [
  100, 150, 200, 300, 400, 600, 800, 1200, 1600, 2400, 3200, 4800, 6400, 9600,
  12800, 20000,
];
export function sngLevel(handIndex: number) {
  const level = Math.floor((handIndex - 1) / 10) + 1;
  const bigBlind = blinds[Math.min(level - 1, blinds.length - 1)];
  return { level, smallBlind: bigBlind / 2, bigBlind };
}

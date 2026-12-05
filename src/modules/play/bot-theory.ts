export type BotTheoryAudit = {
  engineId: string;
  handId: string;
  nodes: {
    basis?:
      | "executed-policy"
      | "executed-approximation"
      | "independent-reference";
    model?: import("../../../engines/policy-core/index").PolicyModelEvidence;
    sequence: number;
    actor: number;
    position: string;
    street: number;
    board: string[];
    combo: string;
    action: string;
    bigBlind: number;
    status: "available" | "unavailable" | "uncovered";
    source?: { hash: string; name: string; depthBb: number };
    frequency?: number;
    gapBb?: number;
    reason?: string;
    actions?: { action: string; frequency: number; evBb?: number }[];
  }[];
};

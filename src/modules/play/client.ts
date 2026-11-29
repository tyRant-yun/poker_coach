import { connectAnalysis } from "../analysis/client";
import type { Reply } from "../analysis/domain";
import type { GameTool } from "./domain";

export async function gameCall<T>(
  tool: GameTool,
  input: Record<string, unknown> = {},
  attempt = 0,
): Promise<T> {
  const connection = await connectAnalysis();
  const response = await fetch(
    tool === "game_strategy_import"
      ? "/api/analysis/strategy-import"
      : "/api/analysis/call",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Riverline-Session": connection.token,
      },
      body: JSON.stringify({
        tool,
        input: {
          workspaceId: connection.workspaceId,
          requestId: crypto.randomUUID(),
          expectedRevision: connection.revision,
          ...input,
        },
      }),
    },
  );
  const reply = (await response.json()) as Reply;
  if (
    !reply.ok &&
    reply.code === "REVISION_CONFLICT" &&
    (tool.startsWith("game_review_") ||
      reply.message === "工作区已更新，请刷新后重试") &&
    attempt < 3
  ) {
    // A rejected workspace revision has not committed this command. Refresh
    // only that envelope; handRevision and all user inputs stay unchanged.
    await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
    return gameCall(tool, input, attempt + 1);
  }
  if (!reply.ok) throw Error(reply.message);
  return reply.data as T;
}

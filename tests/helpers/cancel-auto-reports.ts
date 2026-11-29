import type { APIRequestContext } from "@playwright/test";
// Journey suites share an isolated runtime. Release report-owned long jobs
// after each UX journey so unrelated research jobs keep their own budgets.
export async function cancelAutoReports(request: APIRequestContext) {
  const session = await (await request.get("/api/analysis/session")).json();
  const call = async (tool: string, input: Record<string, unknown> = {}) => {
    const now = await (await request.get("/api/analysis/session")).json();
    return (
      await request.post("/api/analysis/call", {
        headers: { "X-Riverline-Session": session.token },
        data: {
          tool,
          input: {
            workspaceId: session.workspaceId,
            expectedRevision: now.revision,
            requestId: crypto.randomUUID(),
            ...input,
          },
        },
      })
    ).json();
  };
  const list = await call("game_list");
  if (!list.ok) return;
  for (const hand of list.data) {
    if (!hand.complete) continue;
    const report = await call("game_review_report", { handId: hand.id });
    if (report.ok && ["queued", "running"].includes(report.data.status))
      await call("game_review_cancel", { handId: hand.id });
  }
  for (let n = 0; n < 100; n++) {
    const workspace = await call("real_workspace_get");
    if (
      !workspace.ok ||
      !workspace.data.jobs.some((j: any) =>
        ["running", "postprocessing", "cancel_requested"].includes(j.status),
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

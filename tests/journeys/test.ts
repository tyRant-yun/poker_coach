import { test as base } from "@playwright/test";
export * from "@playwright/test";
import { isolatedDataDirectory } from "../../scripts/e2e-plan";

/** Real business-service cleanup between journeys; no fixtures replace rules or analyses. */
export const test = base.extend<{ isolateJourney: void }>({
  isolateJourney: [
    async ({ request, baseURL }, use, testInfo) => {
      isolatedDataDirectory(
        String(testInfo.config.metadata.isolatedDataDirectory ?? ""),
      );
      if (!baseURL || new URL(baseURL).port === "5174")
        throw Error("Journey cleanup cannot target the daily workspace");
      const call = async (
        tool: string,
        input: Record<string, unknown> = {},
      ) => {
        for (let attempt = 0; attempt < 5; attempt++) {
          const session = await (
            await request.get("/api/analysis/session")
          ).json();
          const reply = await (
            await request.post("/api/analysis/call", {
              headers: { "X-Riverline-Session": session.token },
              data: {
                tool,
                input: {
                  workspaceId: session.workspaceId,
                  requestId: crypto.randomUUID(),
                  expectedRevision: session.revision,
                  ...input,
                },
              },
            })
          ).json();
          if (reply.code !== "REVISION_CONFLICT") return reply;
          await new Promise((r) => setTimeout(r, 30));
        }
        throw Error(
          "journey setup could not acquire a stable business revision",
        );
      };
      let list = await call("game_list");
      if (!list.ok) throw Error(JSON.stringify(list));
      const latest = list.data[0];
      if (latest && !latest.complete && !latest.stopped) {
        let reply = await call("game_get", { handId: latest.id });
        for (
          let n = 0;
          reply.ok && !reply.data.complete && !reply.data.stopped && n < 100;
          n++
        ) {
          const h = reply.data,
            a =
              h.legal.find((a: any) => a.kind === "fold") ??
              h.legal.find((a: any) => a.kind === "check" || a.kind === "call");
          if (h.solverPause) {
            reply = await call("game_solver_stop", {
              handId: h.id,
              handRevision: h.revision,
            });
            break;
          }
          reply = await call("game_act", {
            handId: h.id,
            handRevision: h.revision,
            kind: a.kind,
          });
        }
        if (!reply.ok || (!reply.data.complete && !reply.data.stopped))
          throw Error("prior journey left an unfinishable hand");
      }
      list = await call("game_list");
      for (const h of list.data ?? [])
        if (h.complete) await call("game_review_cancel", { handId: h.id });
      await new Promise((r) => setTimeout(r, 50));
      await use();
    },
    { auto: true },
  ],
});

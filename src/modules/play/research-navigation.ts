import { gameCall } from "./client";
import type { ReviewReport } from "./review";

export const draftKey = (id: string) => `riverline.research-pending:${id}`;
export const reviewDetails = () =>
  [...document.querySelectorAll<HTMLDetailsElement>("main details")].map(
    (element, index) => ({
      key: `${index}:${element.querySelector(":scope > summary")?.textContent?.trim() ?? ""}`,
      open: element.open,
    }),
  );
export const returnKey = (id: string) => `riverline.review-return:${id}`;
export async function openReviewResearch(
  handId: string,
  decision: number,
  reportId?: string,
) {
  const report = await gameCall<ReviewReport>("game_review_report", {
    handId,
    ...(reportId ? { reportId } : {}),
  });
  const opened = await gameCall<{ sessionId: string; reportId?: string }>(
    "game_review_open",
    { handId, decision, reportId: report.reportId },
  );
  const params = new URLSearchParams(
    location.pathname === "/hands" ? location.search : "",
  );
  params.set("hand", handId);
  params.set("decision", String(decision));
  if (opened.reportId) params.set("report", opened.reportId);
  try {
    sessionStorage.setItem(
      returnKey(opened.sessionId),
      JSON.stringify({
        url: `/hands?${params}`,
        scrollY: window.scrollY,
        details: reviewDetails(),
      }),
    );
  } catch {
    /* The fixed origin still provides a return route. */
  }
  return `/solver/real?session=${encodeURIComponent(opened.sessionId)}`;
}

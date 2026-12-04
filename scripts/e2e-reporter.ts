import type { Reporter, FullResult, Suite } from "@playwright/test/reporter";
import { writeFileSync } from "node:fs";
export default class EvidenceReporter implements Reporter {
  private suite?: Suite;
  onBegin(_config: unknown, suite: Suite) {
    this.suite = suite;
  }
  onEnd(result: FullResult) {
    const output = process.env.RIVERLINE_E2E_RESULT;
    if (!output) return;
    const tests =
      this.suite?.allTests().map((t) => ({
        title: t.titlePath().filter(Boolean).join(" > "),
        outcome: t.outcome(),
        annotations: t.annotations,
        results: t.results.map((r) => ({
          status: r.status,
          duration: r.duration,
          errors: r.errors.map((e) => e.message),
        })),
      })) ?? [];
    const count = (outcome: string) =>
      tests.filter((t) => t.outcome === outcome).length;
    writeFileSync(
      output,
      JSON.stringify(
        {
          status: result.status,
          passed: count("expected"),
          failed: count("unexpected"),
          skipped: count("skipped"),
          flaky: count("flaky"),
          tests,
        },
        null,
        2,
      ) + "\n",
    );
  }
}

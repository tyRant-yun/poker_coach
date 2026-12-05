import { useEffect, useState } from "react";
import type { TurnPath } from "../../../contracts/solver/turn";
import { readRangeComparison } from "./range-comparison-client";
import { RangeDistributionChart } from "./RangeDistributionChart";
import type { ChartStreet, ChartStreetOption } from "./chart-street-navigation";

export function SolvedRangeComparison({
  solutionId,
  path,
  turnPath,
  hero,
  labels,
  streetOptions,
  onSelectStreet,
  expanded,
  onExpandedChange,
  rangeWarning,
  embedded = false,
  evScale = 1,
}: {
  embedded?: boolean;
  evScale?: number;
  solutionId: string;
  path: number[];
  turnPath?: TurnPath;
  hero?: { player: 0 | 1; combo: string };
  labels?: [string, string];
  streetOptions?: ChartStreetOption[];
  onSelectStreet?: (street: ChartStreet) => void;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  rangeWarning?: string;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = embedded || (expanded ?? localOpen);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState("");
  const [data, setData] = useState<{
    key: string;
    value: Awaited<ReturnType<typeof readRangeComparison>>;
  }>();
  const key = JSON.stringify([solutionId, path, turnPath, labels, evScale]);
  useEffect(() => {
    if (!open || data?.key === key) return;
    let active = true;
    setError("");
    void readRangeComparison({
      solutionId,
      path,
      turnPath,
      labels,
      cancelled: () => !active,
      evScale,
    })
      .then((value) => {
        if (active) setData({ key, value });
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [open, key, tick]);
  const content = (
    <>
      {open &&
        (error ? (
          <div role="alert">
            <p>{error}</p>
            <button onClick={() => setTick((t) => t + 1)}>
              重新读取范围曲线
            </button>
          </div>
        ) : data?.key === key ? (
          <RangeDistributionChart
            series={data.value.series}
            hero={hero}
            quality={data.value.quality}
            board={data.value.board}
            streetOptions={streetOptions}
            onSelectStreet={onSelectStreet}
            rangeWarning={rangeWarning}
          />
        ) : (
          <p role="status">正在读取双方完整范围，完整到达后显示曲线…</p>
        ))}
    </>
  );
  if (embedded)
    return (
      <section aria-label="双方范围权益与EV对比">
        <h4>双方范围权益曲线</h4>
        {content}
      </section>
    );
  return (
    <details
      open={open}
      onToggle={(e) => {
        setLocalOpen(e.currentTarget.open);
        onExpandedChange?.(e.currentTarget.open);
      }}
      aria-label="双方范围权益与EV对比"
    >
      <summary>双方范围权益曲线与平均范围EV</summary>
      {content}
    </details>
  );
}

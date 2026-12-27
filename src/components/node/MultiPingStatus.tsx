import { memo, useState } from "react";
import { clsx } from "clsx";
import { useMetricColorsVersion } from "@/hooks/useMetricColors";
import { usePreferences } from "@/hooks/usePreferences";
import type { HomepagePingDisplayLine } from "@/types/komari";
import { latencyHeatColor, lossHeatColor } from "@/utils/metricTone";
import { formatRouteTimestamp } from "@/utils/returnRoutes";
import { HealthBucketTooltip } from "./HealthBucketTooltip";
import { LatencyBars } from "./LatencyBars";
import { QualityBars } from "./QualityBars";
import { ReturnRouteInlinePill } from "./ReturnRouteBadges";
import { formatHealthBucketTooltip } from "./pingBucketText";

type MultiPingStatusDensity = "large" | "compact";
type MultiPingMetric = "latency" | "loss";

const MultiPingMetricRow = memo(function MultiPingMetricRow({
  line,
  metric,
  density,
  redrawKey,
}: {
  line: HomepagePingDisplayLine;
  metric: MultiPingMetric;
  density: MultiPingStatusDensity;
  redrawKey: string;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const latencyColor = latencyHeatColor(line.lastValue);
  const lossColor = lossHeatColor(line.loss);
  const isLoading = line.loadState === "pending";
  const isError = line.loadState === "error";
  const isUnassigned = line.isAssigned === false;
  const staleError = isError && (line.lastValue != null || line.loss != null);
  const latencyLabel =
    isUnassigned
      ? "后台未绑定"
      : isLoading && line.lastValue == null
      ? "加载中"
      : isError && line.lastValue == null
        ? "加载失败"
        : line.lastValue == null
          ? "无样本"
          : `${Math.round(line.lastValue)}ms`;
  const lossLabel =
    isUnassigned
      ? "后台未绑定"
      : isLoading && line.loss == null
      ? "加载中"
      : isError && line.loss == null
        ? "加载失败"
        : line.loss == null
          ? "—"
          : `${line.loss.toFixed(1)}%`;
  const hoveredBucket =
    hoveredIndex == null ? null : (line.buckets[hoveredIndex] ?? null);
  const tooltip = hoveredBucket
    ? formatHealthBucketTooltip(hoveredBucket, metric)
    : null;
  const chartHeight = density === "compact" ? 9 : 11;
  const value = metric === "latency" ? line.lastValue : line.loss;
  const valueColor = metric === "latency" ? latencyColor : lossColor;
  const unit = metric === "latency" ? "ms" : "%";
  const waiting = isLoading && value == null;
  const displayValue =
    waiting
      ? "..."
      : isError && value == null
        ? "!"
        : value == null
          ? "—"
          : metric === "latency"
            ? Math.round(value)
            : value.toFixed(1);
  const routeDisplay = (line.routeDisplay ?? line.returnLine ?? "").trim();
  const routeTooltipSegment = line.routeTooltip
    ? ` · ${line.routeTooltip}`
    : routeDisplay
      ? ` · 回程 ${routeDisplay}`
      : "";
  return (
    <div
      className="multi-ping-metric-row"
      data-load-state={line.loadState ?? "ready"}
      data-assigned={line.isAssigned ? "true" : "false"}
      title={
        isUnassigned
          ? `${line.taskName} · 后台未绑定该服务器`
          : `${line.taskName}${routeTooltipSegment} · 延迟 ${latencyLabel} · 丢包 ${lossLabel}${
              staleError ? " · 刷新失败，显示上次数据" : ""
            }`
      }
    >
      <div
        className={clsx(
          "multi-ping-metric-head",
          metric === "loss" && !routeDisplay && "is-value-only",
        )}
      >
        {metric === "latency" && (
          <span className="multi-ping-name-wrap">
            <span className="multi-ping-name">{line.taskName}</span>
            {isUnassigned && <span className="multi-ping-unassigned">未绑定</span>}
          </span>
        )}
        {metric === "loss" && routeDisplay ? (
          <ReturnRouteInlinePill
            line={routeDisplay}
            asymmetric={Boolean(line.routeAsymmetric)}
            tooltip={line.routeTooltip}
          />
        ) : null}
        <strong
          className="multi-ping-value tabular"
          style={{
            color: value == null ? "var(--text-tertiary)" : valueColor,
          }}
        >
          {displayValue}
          {value != null && <small>{unit}</small>}
        </strong>
      </div>
      <span className="multi-ping-buckets">
        {metric === "latency" ? (
          <LatencyBars
            buckets={line.buckets}
            redrawKey={redrawKey}
            height={chartHeight}
            onHoverIndex={setHoveredIndex}
          />
        ) : (
          <QualityBars
            buckets={line.buckets}
            redrawKey={redrawKey}
            height={chartHeight}
            onHoverIndex={setHoveredIndex}
          />
        )}
        <HealthBucketTooltip
          text={tooltip}
          index={hoveredIndex}
          count={line.buckets.length}
        />
      </span>
    </div>
  );
});

const MultiPingMetricColumn = memo(function MultiPingMetricColumn({
  lines,
  metric,
  density,
  redrawKey,
}: {
  lines: HomepagePingDisplayLine[];
  metric: MultiPingMetric;
  density: MultiPingStatusDensity;
  redrawKey: string;
}) {
  return (
    <div
      className="multi-ping-metric-column"
      aria-label={metric === "latency" ? "延迟" : "丢包"}
    >
      {lines.map((line) => (
        <MultiPingMetricRow
          key={line.taskId}
          line={line}
          metric={metric}
          density={density}
          redrawKey={redrawKey}
        />
      ))}
    </div>
  );
});

export const MultiPingStatus = memo(function MultiPingStatus({
  lines,
  density,
  className,
  ipStack = "v4",
  hasV6Toggle = false,
  routeUpdatedAt,
  onIpStackChange,
}: {
  lines: HomepagePingDisplayLine[];
  density: MultiPingStatusDensity;
  className?: string;
  ipStack?: "v4" | "v6";
  hasV6Toggle?: boolean;
  routeUpdatedAt?: string;
  onIpStackChange?: (stack: "v4" | "v6") => void;
}) {
  const { resolvedAppearance } = usePreferences();
  const colorsVersion = useMetricColorsVersion();
  const redrawKey = `${resolvedAppearance}:${colorsVersion}`;
  const hasAnyReturnRoute = lines.some((line) =>
    Boolean((line.routeDisplay ?? line.returnLine ?? "").trim()),
  );
  const formattedTime = formatRouteTimestamp(routeUpdatedAt);
  const showStackBar = (hasV6Toggle && Boolean(onIpStackChange)) || Boolean(formattedTime);
  const footerLabel = formattedTime
    ? `路由 · ${formattedTime}`
    : `路由 · ${ipStack === "v6" ? "IPv6" : "IPv4"}`;

  return (
    <div
      className={clsx("multi-ping-status", `is-${density}`, className)}
      data-has-return-route={hasAnyReturnRoute ? "true" : undefined}
      role="group"
      aria-label="三网延迟与丢包"
    >
      <div className="multi-ping-columns">
        <MultiPingMetricColumn
          lines={lines}
          metric="latency"
          density={density}
          redrawKey={redrawKey}
        />
        <MultiPingMetricColumn
          lines={lines}
          metric="loss"
          density={density}
          redrawKey={redrawKey}
        />
      </div>
      {showStackBar ? (
        <div
          className="multi-ping-stack-bar"
          onClick={(event) => event.stopPropagation()}
        >
          <span className="multi-ping-stack-label">{footerLabel}</span>
          {hasV6Toggle && onIpStackChange ? (
            <div
              className="multi-ping-stack-switch"
              role="tablist"
              aria-label="切换 IPv4 或 IPv6 三网探测"
            >
              <button
                type="button"
                role="tab"
                aria-selected={ipStack === "v4"}
                className={clsx(
                  "multi-ping-stack-btn",
                  ipStack === "v4" && "is-active",
                )}
                onClick={() => onIpStackChange("v4")}
              >
                V4
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={ipStack === "v6"}
                className={clsx(
                  "multi-ping-stack-btn",
                  ipStack === "v6" && "is-active",
                )}
                onClick={() => onIpStackChange("v6")}
              >
                V6
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

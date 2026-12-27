import { memo } from "react";
import { clsx } from "clsx";
import {
  getReturnRouteTone,
  type ReturnRouteBlockedBadge,
  type ReturnRouteSummaryBadge,
} from "@/utils/returnRoutes";

export const ReturnRouteSummaryBadges = memo(function ReturnRouteSummaryBadges({
  badges,
  blockedBadge,
}: {
  badges: ReturnRouteSummaryBadge[];
  blockedBadge?: ReturnRouteBlockedBadge | null;
}) {
  if (badges.length === 0 && !blockedBadge) return null;

  return (
    <>
      {badges.map((badge) => (
        <span
          key={badge.key}
          className={clsx(
            "return-route-chip",
            badge.asymmetric && "is-asymmetric",
          )}
          data-route-tone={badge.tone}
          title={badge.title}
        >
          {badge.prefix ? (
            <span className="return-route-chip-prefix">{badge.prefix}</span>
          ) : null}
          <span className="return-route-chip-line">{badge.line}</span>
        </span>
      ))}
      {blockedBadge ? (
        <span
          className="return-route-chip is-blocked"
          data-route-tone="blocked"
          data-confidence={blockedBadge.highConfidence ? "high" : "suspected"}
          title={blockedBadge.title}
        >
          <span className="return-route-chip-line">{blockedBadge.label}</span>
        </span>
      ) : null}
    </>
  );
});

export const ReturnRouteInlinePill = memo(function ReturnRouteInlinePill({
  line,
  asymmetric = false,
  tooltip,
}: {
  line: string;
  asymmetric?: boolean;
  tooltip?: string;
}) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const tone = asymmetric ? "asymmetric" : getReturnRouteTone(trimmed);

  return (
    <span
      className={clsx(
        "return-route-inline-pill",
        asymmetric && "is-asymmetric",
      )}
      data-route-tone={tone}
      title={tooltip || `回程线路 · ${trimmed}`}
    >
      <span className="return-route-inline-text">{trimmed}</span>
      <i className="return-route-inline-dot" aria-hidden="true" />
    </span>
  );
});

import { useMemo } from "react";
import { useFakePingFallback } from "@/hooks/useFakePing";
import { useHourlyClock, useMinuteClock } from "@/hooks/useClock";
import { useNodeCardSnapshots } from "@/hooks/useNode";
import { useNodeForwardRoute, useNodeReturnRoute } from "@/hooks/useReturnRoutes";
import {
  useNodeIpv6PingLines,
  usePublicPingTasksCatalog,
} from "@/hooks/useIpv6MultiPing";
import {
  buildPingBuckets,
  useNodePingOverview,
  useNodePingOverviewLines,
  usePingBuckets,
} from "@/hooks/usePingOverview";
import { useThemeSettings } from "@/hooks/useThemeSettings";
import type { HomepagePingDisplayLine, HomepagePingLine } from "@/types/komari";
import { formatRenewalPrice } from "@/utils/billing";
import { getExpireTextColor } from "@/utils/expireStatus";
import { getTrafficResetDisplay } from "@/utils/trafficReset";
import {
  formatBytes,
  formatByteRate,
  formatExpireDays,
  formatUptimeDays,
  joinDisplayParts,
  parseTags,
} from "@/utils/format";
import {
  latencyHeatColor,
  lossHeatColor,
  trafficUsageColor,
} from "@/utils/metricTone";
import { resolveTrafficUsage, trafficTypeLabel, type TrafficDisplay } from "@/utils/traffic";
import { resolveOsInfo } from "@/components/ui/OsLogo";
import { buildFakeHomepagePingLine } from "@/utils/fakePing";
import {
  hasHomepagePingTaskBinding,
  HOMEPAGE_MULTI_PING_TASK_COUNT,
  resolveHomepageMultiPingTaskIds,
} from "@/utils/pingTasks";
import {
  buildReturnRouteSummaryBadges,
  getForwardLineForPingTask,
  getReturnLineForPingTask,
  getReturnRouteBlockedBadge,
  mergeForwardAndReturnRoute,
  resolveNodeIpv6PingTasks,
} from "@/utils/returnRoutes";

interface NodeCardModelOptions {
  pingBucketCount?: number;
  includeMultiPing?: boolean;
  ipStack?: "v4" | "v6";
}

export function shouldRenderHomepagePingBars(
  hasRealHomepagePingBinding: boolean,
  pingIsAssigned: boolean,
) {
  return hasRealHomepagePingBinding || pingIsAssigned;
}

export function useNodeCardModel(
  uuid: string,
  {
    pingBucketCount,
    includeMultiPing = false,
    ipStack = "v4",
  }: NodeCardModelOptions = {},
) {
  const { meta, metrics, trafficTrend } = useNodeCardSnapshots(uuid);
  const {
    showCardGroup,
    trafficResetDays,
    fakePingForUnbound,
    homepagePingBindings,
    enableHomepageMultiPing,
    homepageMultiPingTaskIds,
    homepageMultiPingNodeTaskIds,
    showReturnRoute,
  } = useThemeSettings();
  const returnRoute = useNodeReturnRoute(uuid, showReturnRoute);
  const { node: forwardRoute, snapshotUpdatedAt: forwardUpdatedAt } =
    useNodeForwardRoute(uuid, showReturnRoute);
  const effectiveMultiPingTaskIds = useMemo(
    () =>
      resolveHomepageMultiPingTaskIds(
        uuid,
        homepageMultiPingTaskIds,
        homepageMultiPingNodeTaskIds,
      ),
    [homepageMultiPingNodeTaskIds, homepageMultiPingTaskIds, uuid],
  );
  const multiPingActive =
    includeMultiPing &&
    enableHomepageMultiPing &&
    effectiveMultiPingTaskIds.length === HOMEPAGE_MULTI_PING_TASK_COUNT;
  const realPing = useNodePingOverview(uuid, !multiPingActive);
  const realPingLines = useNodePingOverviewLines(uuid, multiPingActive);
  const publicPingTasks = usePublicPingTasksCatalog(multiPingActive);
  const v6PingTasks = useMemo(
    () =>
      multiPingActive
        ? resolveNodeIpv6PingTasks(uuid, publicPingTasks, effectiveMultiPingTaskIds)
        : [],
    [effectiveMultiPingTaskIds, multiPingActive, publicPingTasks, uuid],
  );
  const hasV6MultiPing = v6PingTasks.length > 0;
  const activeIpStack: "v4" | "v6" =
    ipStack === "v6" && hasV6MultiPing ? "v6" : "v4";
  const v6PingLines = useNodeIpv6PingLines({
    uuid,
    tasks: v6PingTasks,
    active: activeIpStack === "v6",
    pingBucketCount,
    returnRoute,
    forwardRoute,
    showReturnRoute,
  });
  const hasRealHomepagePingBinding = useMemo(
    () =>
      multiPingActive || hasHomepagePingTaskBinding(uuid, homepagePingBindings),
    [homepagePingBindings, multiPingActive, uuid],
  );
  const now = useHourlyClock();
  const ping = useFakePingFallback(
    uuid,
    realPing,
    metrics?.online === true,
    fakePingForUnbound && !multiPingActive,
    homepagePingBindings,
  );
  // 状态跟随每条任务数据进入 Store,不再订阅全局 isRefreshing。这样后台轮询开始/结束
  // 时不会让所有节点卡片仅因一个布尔值变化而重渲染。
  const pingLoading =
    hasRealHomepagePingBinding && (ping.loadState ?? "pending") === "pending";
  const pingError =
    hasRealHomepagePingBinding && ping.loadState === "error";
  const shouldRenderPingBars = shouldRenderHomepagePingBars(
    hasRealHomepagePingBinding,
    ping.isAssigned,
  );
  const pingBuckets = usePingBuckets(
    ping,
    pingBucketCount,
    !multiPingActive,
  );
  // 与 usePingBuckets 同理:窗口按分钟前移,不依赖数据刷新才滑动。
  const bucketNow = useMinuteClock(multiPingActive);
  const homepagePingLines = useMemo<HomepagePingDisplayLine[]>(() => {
    if (
      !multiPingActive
    ) {
      return [];
    }
    return effectiveMultiPingTaskIds.map((taskId) => {
      const loaded = realPingLines.find((line) => line.taskId === taskId);
      const sourceLine: HomepagePingLine =
        loaded ?? {
          taskId,
          taskName: `任务 #${taskId}`,
          client: uuid,
          isAssigned: true,
          loadState: "pending",
          lastValue: null,
          samples: [],
          max: 1,
          loss: null,
        };
      const line =
        fakePingForUnbound &&
        metrics?.online === true &&
        sourceLine.isAssigned === false
          ? buildFakeHomepagePingLine(
              sourceLine,
              Math.floor(bucketNow / 60_000),
            )
          : sourceLine;
      const returnLine = showReturnRoute
        ? getReturnLineForPingTask(returnRoute, taskId)
        : "";
      const forwardLine = showReturnRoute
        ? getForwardLineForPingTask(forwardRoute, taskId, line.taskName, 4)
        : "";
      const merged = showReturnRoute
        ? mergeForwardAndReturnRoute(forwardLine, returnLine)
        : null;
      return {
        ...line,
        buckets: buildPingBuckets(line, pingBucketCount, bucketNow),
        ...(returnLine ? { returnLine } : {}),
        ...(forwardLine ? { forwardLine } : {}),
        ...(merged?.display
          ? {
              routeDisplay: merged.display,
              routeAsymmetric: merged.asymmetric,
              routeTooltip: merged.detail,
            }
          : {}),
      };
    });
  }, [
    bucketNow,
    effectiveMultiPingTaskIds,
    fakePingForUnbound,
    forwardRoute,
    metrics?.online,
    multiPingActive,
    pingBucketCount,
    realPingLines,
    returnRoute,
    showReturnRoute,
    uuid,
  ]);
  const activeHomepagePingLines =
    activeIpStack === "v6" ? v6PingLines : homepagePingLines;
  const activeIpVersion: 4 | 6 = activeIpStack === "v6" ? 6 : 4;
  const returnRouteBadges = useMemo(
    () =>
      showReturnRoute
        ? buildReturnRouteSummaryBadges(
            returnRoute,
            activeHomepagePingLines,
            forwardRoute,
            activeIpVersion,
          )
        : [],
    [
      activeHomepagePingLines,
      activeIpVersion,
      forwardRoute,
      returnRoute,
      showReturnRoute,
    ],
  );
  const routeUpdatedAt = showReturnRoute
    ? forwardRoute?.updatedAt ?? (returnRoute ? forwardUpdatedAt : undefined)
    : undefined;
  const returnRouteBlockedBadge = useMemo(
    () => (showReturnRoute ? getReturnRouteBlockedBadge(returnRoute) : null),
    [returnRoute, showReturnRoute],
  );

  const metaModel = useMemo(() => {
    if (!meta) return null;
    const tags = parseTags(meta.tags);
    const group = showCardGroup ? meta.group : undefined;
    const subtitleParts = [group, meta.public_remark]
      .map((part) => part?.trim())
      .filter((part): part is string => Boolean(part));
    const subtitleLabels = new Set(subtitleParts.map((part) => part.toLowerCase()));
    const compactFooterTags = tags.filter(
      (tag) => !subtitleLabels.has(tag.label.trim().toLowerCase()),
    );
    const fallbackFooterTags =
      tags.length > 0
        ? tags
        : group
          ? [{ label: group, color: "gray" }]
          : [];
    return {
      tags,
      footerTags: fallbackFooterTags,
      compactFooterTags,
      subtitle: joinDisplayParts(subtitleParts),
      expire: formatExpireDays(meta.expired_at, now),
      expireColor: getExpireTextColor(meta.expired_at, now),
      trafficReset: getTrafficResetDisplay(meta.expired_at, now, trafficResetDays[uuid], {
        day: meta.traffic_reset_day,
        time: meta.traffic_reset_time,
        timezone: meta.traffic_reset_timezone,
        at: meta.traffic_reset_at,
      }),
      renewalPrice: formatRenewalPrice(meta),
      osName: resolveOsInfo(meta.os).name,
      loadBaseline: meta.cpu_cores > 0 ? meta.cpu_cores : 4,
    };
  }, [meta, now, showCardGroup, trafficResetDays, uuid]);

  // ping 派生的颜色只在 ping item 变化时才变。
  const pingModel = useMemo(
    () => ({
      latencyColor: latencyHeatColor(ping.lastValue),
      lossColor: lossHeatColor(ping.loss),
      hasRealHomepagePingBinding,
      // 保留旧字段供外部模型消费者兼容；它表示真实配置状态。
      hasHomepagePingBinding: hasRealHomepagePingBinding,
      shouldRenderPingBars,
      pingLoading,
      pingError,
    }),
    [
      hasRealHomepagePingBinding,
      ping,
      pingError,
      pingLoading,
      shouldRenderPingBars,
    ],
  );

  return useMemo(() => {
    if (!meta || !metrics || !metaModel) {
      return {
        node: undefined,
        trafficTrend,
        ping,
        pingBuckets,
        homepagePingLines: activeHomepagePingLines,
        hasV6MultiPing,
        activeIpStack,
        returnRoute,
        returnRouteBadges,
        returnRouteBlockedBadge,
        routeUpdatedAt,
      };
    }

    const { loadBaseline } = metaModel;

    // 流量配额：按节点的 traffic_limit_type（与后端一致）把累计上/下行算成"已用"，
    // 在这里一次性算出剩余和使用占比，让两种卡片布局共用这套计算。
    const trafficUsage = resolveTrafficUsage(
      meta.traffic_limit_type,
      metrics.trafficUp,
      metrics.trafficDown,
      meta.traffic_limit,
    );
    const trafficUsedLabel = formatBytes(trafficUsage.used);
    // 不限量时渲染成 ∞，让剩余值和"已用/上限"那行与限量情况保持一致
    //（"剩余 ∞" + "2.73 GB / ∞"）。
    const trafficLimitLabel = trafficUsage.unlimited ? "∞" : formatBytes(trafficUsage.limit);
    const trafficColor = trafficUsage.unlimited
      ? "var(--status-success)"
      : trafficUsageColor(trafficUsage.fraction);
    const traffic: TrafficDisplay = {
      fraction: trafficUsage.fraction,
      color: trafficColor,
      remainingLabel: trafficUsage.unlimited ? "∞" : formatBytes(trafficUsage.remaining),
      detail: `${trafficUsedLabel} / ${trafficLimitLabel}`,
      typeLabel: trafficTypeLabel(meta.traffic_limit_type),
    };

    return {
      node: { ...meta, ...metrics },
      trafficTrend,
      ping,
      pingBuckets,
      homepagePingLines: activeHomepagePingLines,
      hasV6MultiPing,
      activeIpStack,
      returnRoute,
      returnRouteBadges,
      returnRouteBlockedBadge,
      routeUpdatedAt,
      traffic,
      ...metaModel,
      ...pingModel,
      uptime: formatUptimeDays(metrics.uptime),
      loadFraction: Math.max(0, Math.min(1, metrics.load1 / loadBaseline)),
      upRate: formatByteRate(metrics.netUp),
      downRate: formatByteRate(metrics.netDown),
      isOnline: metrics.online === true,
      isOffline: metrics.online === false,
    };
  }, [
    activeHomepagePingLines,
    activeIpStack,
    hasV6MultiPing,
    meta,
    metrics,
    metaModel,
    pingModel,
    ping,
    pingBuckets,
    returnRoute,
    returnRouteBadges,
    returnRouteBlockedBadge,
    routeUpdatedAt,
    trafficTrend,
  ]);
}

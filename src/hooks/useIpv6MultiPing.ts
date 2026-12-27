import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useMinuteClock } from "@/hooks/useClock";
import { buildPingBuckets, buildPingOverviewItems } from "@/hooks/usePingOverview";
import { getPingOverview, getPublicPingTasks } from "@/services/api";
import type {
  HomepagePingDisplayLine,
  HomepagePingLine,
  PingTask,
  PublicForwardRouteNode,
  PublicReturnRoute,
} from "@/types/komari";
import {
  getForwardLineForPingTask,
  getReturnLineForPingTask,
  mergeForwardAndReturnRoute,
} from "@/utils/returnRoutes";

const EMPTY_TASKS: PingTask[] = [];
const EMPTY_LINES: HomepagePingDisplayLine[] = [];

export function usePublicPingTasksCatalog(enabled = true): PingTask[] {
  const { data } = useQuery({
    queryKey: ["public-ping-tasks"],
    queryFn: ({ signal }) => getPublicPingTasks({ signal }),
    enabled,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  return data ?? EMPTY_TASKS;
}

export function useNodeIpv6PingLines({
  uuid,
  tasks,
  active,
  pingBucketCount,
  returnRoute,
  forwardRoute,
  showReturnRoute,
}: {
  uuid: string;
  tasks: ReadonlyArray<PingTask>;
  active: boolean;
  pingBucketCount?: number;
  returnRoute?: PublicReturnRoute;
  forwardRoute?: PublicForwardRouteNode;
  showReturnRoute: boolean;
}): HomepagePingDisplayLine[] {
  const taskIdsKey = tasks.map((task) => task.id).join(",");
  const enabled = active && Boolean(uuid) && tasks.length > 0;
  const bucketNow = useMinuteClock(enabled);

  const { data, isError } = useQuery({
    queryKey: ["node-v6-ping-overview", uuid, taskIdsKey],
    queryFn: async ({ signal }) => {
      const results = await Promise.all(
        tasks.map(async (task): Promise<HomepagePingLine> => {
          try {
            const overview = await getPingOverview(1, task.id, {
              signal,
              entityIds: [uuid],
              includeStats: true,
            });
            const items = buildPingOverviewItems(
              task.id,
              overview.records,
              overview.stats ?? [],
              overview.intervalSeconds,
            );
            const item = items.get(uuid);
            if (item) {
              return {
                taskId: task.id,
                taskName: task.name || `任务 #${task.id}`,
                ...item,
                loadState: "ready",
              };
            }
            return {
              taskId: task.id,
              taskName: task.name || `任务 #${task.id}`,
              client: uuid,
              isAssigned: true,
              loadState: "ready",
              lastValue: null,
              samples: [],
              max: 1,
              loss: null,
            };
          } catch (error) {
            if (signal.aborted) throw error;
            return {
              taskId: task.id,
              taskName: task.name || `任务 #${task.id}`,
              client: uuid,
              isAssigned: true,
              loadState: "error",
              lastValue: null,
              samples: [],
              max: 1,
              loss: null,
            };
          }
        }),
      );
      return results;
    },
    enabled,
    staleTime: 45_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  return useMemo<HomepagePingDisplayLine[]>(() => {
    if (!enabled) return EMPTY_LINES;
    return tasks.map((task) => {
      const loaded = data?.find((line) => line.taskId === task.id);
      const sourceLine: HomepagePingLine = loaded ?? {
        taskId: task.id,
        taskName: task.name || `任务 #${task.id}`,
        client: uuid,
        isAssigned: true,
        loadState: isError ? "error" : "pending",
        lastValue: null,
        samples: [],
        max: 1,
        loss: null,
      };
      const returnLine = showReturnRoute
        ? getReturnLineForPingTask(returnRoute, task.id)
        : "";
      const forwardLine = showReturnRoute
        ? getForwardLineForPingTask(forwardRoute, task.id, sourceLine.taskName, 6)
        : "";
      const merged = showReturnRoute
        ? mergeForwardAndReturnRoute(forwardLine, returnLine)
        : null;
      return {
        ...sourceLine,
        buckets: buildPingBuckets(sourceLine, pingBucketCount, bucketNow),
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
    data,
    enabled,
    forwardRoute,
    isError,
    pingBucketCount,
    returnRoute,
    showReturnRoute,
    tasks,
    uuid,
  ]);
}

import { useQuery } from "@tanstack/react-query";
import { getPublicForwardRoutes, getPublicReturnRoutes } from "@/services/api";
import type {
  PublicForwardRouteNode,
  PublicForwardRouteSnapshot,
  PublicReturnRoute,
  PublicReturnRouteMap,
} from "@/types/komari";
import {
  getForwardRouteForNode,
  getReturnRouteForNode,
} from "@/utils/returnRoutes";

const EMPTY_RETURN_ROUTES: PublicReturnRouteMap = {};
const EMPTY_FORWARD_ROUTES: PublicForwardRouteSnapshot = { nodes: {} };

export function usePublicReturnRoutes(enabled = true) {
  return useQuery({
    queryKey: ["public-return-routes"],
    queryFn: ({ signal }) => getPublicReturnRoutes({ signal }),
    enabled,
    staleTime: 45_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

export function usePublicForwardRoutes(enabled = true) {
  return useQuery({
    queryKey: ["public-forward-routes"],
    queryFn: ({ signal }) => getPublicForwardRoutes({ signal }),
    enabled,
    staleTime: 2 * 60_000,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

export function useNodeReturnRoute(
  uuid: string,
  enabled = true,
): PublicReturnRoute | undefined {
  const { data } = usePublicReturnRoutes(enabled);
  return getReturnRouteForNode(data ?? EMPTY_RETURN_ROUTES, uuid);
}

export function useNodeForwardRoute(
  uuid: string,
  enabled = true,
): { node?: PublicForwardRouteNode; snapshotUpdatedAt?: string } {
  const { data } = usePublicForwardRoutes(enabled);
  const snapshot = data ?? EMPTY_FORWARD_ROUTES;
  return {
    node: getForwardRouteForNode(snapshot, uuid),
    snapshotUpdatedAt: snapshot.updatedAt,
  };
}

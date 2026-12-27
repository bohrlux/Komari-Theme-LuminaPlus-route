#!/usr/bin/env python3
"""
Lite-Plus forward-route prober (China CT/CU/CM -> overseas nodes via Globalping API).

- Reads enabled return_route_tasks from Lite-Plus SQLite DB in read-only mode,
  automatically scoping to active overseas nodes (both IPv4 and IPv6).
- Reuses Lite-Plus's auto-updated BGP prefix database (/opt/lite/data/return-route-bgp-prefixes.json)
  for consistent route classification (CN2 GIA / CN2 GT / 163 / CUG VIP / CUG 优化 / 9929 / 4837 / CMIN2 / CMI / CMNET).
- Writes strictly sanitized JSON (UUID, ping_task_id, carrier, ip_version, line, timestamps only;
  NO raw IP addresses or traceroute hops) atomically to state & theme dist paths.
"""

from __future__ import annotations

import argparse
import datetime as dt
import ipaddress
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

GLOBALPING_API = "https://api.globalping.io/v1"
USER_AGENT = "lite-forward-route/1.0 (+https://github.com/nuomiiiii/Lite-Plus)"
DEFAULT_DB = "/opt/lite/data/lite.db"
DEFAULT_BGP_PREFIXES = "/opt/lite/data/return-route-bgp-prefixes.json"
DEFAULT_OVERRIDES = "/opt/lite/data/forward-route-overrides.json"
DEFAULT_STATE = "/var/lib/lite-forward-route/forward-routes.json"
DEFAULT_PUBLISH = "/opt/lite/data/theme/LuminaPlus/dist/forward-routes.json"

STALE_KEEP_SECONDS = 24 * 3600

CITY_RANK = {
    "Shanghai": 0,
    "Hangzhou": 1,
    "Wuxi": 2,
    "Suzhou": 2,
    "Nanjing": 2,
    "Guangzhou": 3,
    "Beijing": 4,
    "Shenzhen": 4,
    "Changsha": 5,
    "Yangzhou": 6,
    "Chongqing": 7,
    "Guilin": 8,
    "Zhengzhou": 9,
    "Kunming": 10,
}

# Only China Telecom's 3 international CN2 gateways (Beijing / Shanghai / Guangzhou) have
# direct CN2 GIA PE access without a provincial 202.97.* hop.
CN2_GATEWAY_CITIES = {"Shanghai", "Beijing", "Guangzhou"}

# Carrier eyeball ASNs.
# Note: AS9929 is intentionally excluded as a Unicom source probe so normal 4837 nodes
# are never misclassified as 9929 simply because the probe itself sits on AS9929.
# Note: AS56041 (Ningbo) is deprioritized/excluded when tunneled (validated by hop check).
CARRIER_ASNS: dict[str, set[int]] = {
    "telecom": {4134, 4812, 23650},
    "unicom": {4837, 17621, 4808},
    "mobile": {56040, 9808, 56045, 56047, 56048, 24445, 56042, 56044, 56046, 56041},
}

# Preferred ASN priority per carrier (puts proven IPv4/native probes first)
CARRIER_ASN_RANK: dict[str, dict[int, int]] = {
    "telecom": {4134: 0, 4812: 1, 23650: 2},
    "unicom": {4837: 0, 17621: 1, 4808: 2},
    "mobile": {56040: 0, 9808: 1, 56045: 2, 56047: 3, 24445: 4, 56048: 5, 56041: 99},
}

NET_202_97 = ipaddress.ip_network("202.97.0.0/16")
NET_59_43 = ipaddress.ip_network("59.43.0.0/16")
NET_CGNAT = ipaddress.ip_network("100.64.0.0/10")


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def iso_utc(ts: dt.datetime | None = None) -> str:
    value = ts or utc_now()
    return value.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_iso_utc(raw: str | None) -> dt.datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    try:
        return dt.datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None


def http_json(
    url: str,
    payload: dict[str, Any] | None = None,
    timeout: int = 20,
) -> tuple[int, dict[str, str], Any]:
    headers = {
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    data = None
    method = "GET"
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
        method = "POST"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            return resp.status, dict(resp.headers.items()), json.loads(body) if body else None
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(body)
        except ValueError:
            parsed = {"raw": body[:300]}
        return exc.code, dict(exc.headers.items()), parsed


def is_public_ip(ip_str: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        ip = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return None
    if not ip.is_global or ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
        return None
    if isinstance(ip, ipaddress.IPv4Address) and ip in NET_CGNAT:
        return None
    return ip


class PrefixMatcher:
    def __init__(self, bgp_path: str) -> None:
        raw = json.loads(Path(bgp_path).read_text(encoding="utf-8"))
        groups = raw.get("prefix_groups") or {}
        self.v4: dict[str, list[ipaddress.IPv4Network]] = {}
        self.v6: dict[str, list[ipaddress.IPv6Network]] = {}
        for group, cidrs in groups.items():
            v4_list: list[ipaddress.IPv4Network] = []
            v6_list: list[ipaddress.IPv6Network] = []
            for cidr in cidrs:
                try:
                    net = ipaddress.ip_network(cidr, strict=False)
                except ValueError:
                    continue
                if isinstance(net, ipaddress.IPv4Network):
                    v4_list.append(net)
                else:
                    v6_list.append(net)
            self.v4[group] = v4_list
            self.v6[group] = v6_list
        # Ensure 59.43.0.0/16 is always included in cn2_backbone (matches return_route_signatures.json)
        self.v4.setdefault("cn2_backbone", []).append(NET_59_43)

    def match(self, ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> set[str]:
        table = self.v4 if isinstance(ip, ipaddress.IPv4Address) else self.v6
        hits: set[str] = set()
        for group, nets in table.items():
            for net in nets:
                if ip in net:
                    hits.add(group)
                    break
        return hits


def classify_forward_hops(
    hops: list[dict[str, Any]],
    target_ip: str,
    carrier: str,
    probe_city: str,
    matcher: PrefixMatcher,
) -> str:
    """
    Classify a China -> Overseas traceroute into the exact Lite-Plus line vocabulary:
    CN2 GIA, CN2 GT, 163, CUG VIP, CUG 优化, 9929, 4837, CMIN2, CMI, CMNET, or "".
    """
    target_obj = is_public_ip(target_ip)
    hop_entries: list[tuple[ipaddress.IPv4Address | ipaddress.IPv6Address, set[str]]] = []
    all_groups: set[str] = set()

    for hop in hops:
        addr = hop.get("resolvedAddress")
        if not addr or not isinstance(addr, str):
            continue
        ip = is_public_ip(addr)
        if ip is None:
            continue
        if target_obj is not None and ip == target_obj:
            continue
        groups = matcher.match(ip)
        hop_entries.append((ip, groups))
        all_groups.update(groups)

    # Guard against tunneled/VPN probes (zero recognized Chinese carrier hops)
    if not all_groups:
        return ""

    # 1. Carrier-focused premium detection first
    if carrier == "telecom":
        if "cn2_global" in all_groups:
            return "CN2 GIA"
        if "cn2_backbone" in all_groups:
            # Find first cn2_backbone hop; count 202.97.* (163 backbone) hops BEFORE it
            first_cn2_idx = next(
                (i for i, (_, g) in enumerate(hop_entries) if "cn2_backbone" in g),
                -1,
            )
            backbone_163_before = sum(
                1
                for ip, _ in hop_entries[:first_cn2_idx]
                if isinstance(ip, ipaddress.IPv4Address) and ip in NET_202_97
            )
            if backbone_163_before >= 2 or (
                backbone_163_before >= 1 and probe_city in CN2_GATEWAY_CITIES
            ):
                return "CN2 GT"
            return "CN2 GIA"
        if "telecom_163" in all_groups:
            return "163"

    elif carrier == "unicom":
        has_10099 = "unicom_10099" in all_groups
        has_9929 = "unicom_9929" in all_groups
        has_4837 = "unicom_4837" in all_groups
        if has_10099 and has_9929:
            return "CUG VIP"
        if has_9929:
            return "9929"
        if has_10099 and has_4837:
            return "CUG \u4f18\u5316"
        if has_4837:
            return "4837"

    elif carrier == "mobile":
        if "cmin2" in all_groups:
            return "CMIN2"
        if "cmi" in all_groups:
            return "CMI"
        if "cmnet" in all_groups:
            return "CMNET"

    # 2. Cross-carrier fallback (matches Lite-Plus preference order)
    if "unicom_10099" in all_groups and "unicom_9929" in all_groups:
        return "CUG VIP"
    if "unicom_9929" in all_groups:
        return "9929"
    if "unicom_10099" in all_groups and "unicom_4837" in all_groups:
        return "CUG \u4f18\u5316"
    if "cmin2" in all_groups:
        return "CMIN2"
    if "cmi" in all_groups:
        return "CMI"
    if "cn2_global" in all_groups or "cn2_backbone" in all_groups:
        return "CN2 GIA"
    if "telecom_163" in all_groups:
        return "163"
    if "unicom_4837" in all_groups:
        return "4837"
    if "cmnet" in all_groups:
        return "CMNET"
    return ""


def fetch_cn_probes() -> list[dict[str, Any]]:
    code, _, data = http_json(f"{GLOBALPING_API}/probes", timeout=20)
    if code != 200 or not isinstance(data, list):
        raise RuntimeError(f"Failed to fetch Globalping probes: HTTP {code}")
    return [
        p
        for p in data
        if isinstance(p, dict) and (p.get("location") or {}).get("country") == "CN"
    ]


def build_carrier_candidates(
    cn_probes: list[dict[str, Any]],
    carrier: str,
    ip_version: int,
) -> list[dict[str, Any]]:
    """
    Build ordered Globalping location selectors for a carrier (primary + fallback).
    For IPv4, prefer Shanghai/East-China eyeball probes.
    For IPv6, avoid overly narrow city filters so Globalping routes to IPv6-capable CN probes.
    """
    asns = CARRIER_ASNS.get(carrier, set())
    asn_rank = CARRIER_ASN_RANK.get(carrier, {})
    seen_city_asn: set[tuple[str, int]] = set()
    ranked: list[tuple[int, int, int, str, int]] = []

    for probe in cn_probes:
        loc = probe.get("location") or {}
        asn = loc.get("asn")
        city = str(loc.get("city") or "").strip()
        if asn not in asns or not city:
            continue
        tags = probe.get("tags") or []
        eyeball_rank = 0 if "eyeball-network" in tags else 1
        a_rank = asn_rank.get(asn, 50)
        c_rank = CITY_RANK.get(city, 50)
        key = (city, asn)
        if key in seen_city_asn:
            continue
        seen_city_asn.add(key)
        # For mobile, ASN reliability (e.g. AS56040 Guangzhou) matters more than city rank
        if carrier == "mobile":
            ranked.append((eyeball_rank, a_rank, c_rank, city, asn))
        else:
            ranked.append((eyeball_rank, c_rank, a_rank, city, asn))

    ranked.sort()

    if ip_version == 6:
        # For IPv6, pick up to 2 top ASNs country-wide (many CN city probes are IPv4-only)
        seen_asns: set[int] = set()
        locs: list[dict[str, Any]] = []
        for _, _, _, _, asn in ranked:
            if asn == 56041 or asn in seen_asns:
                continue
            seen_asns.add(asn)
            locs.append({"country": "CN", "asn": asn, "limit": 1})
            if len(locs) >= 2:
                break
        return locs

    locs = []
    for _, _, _, city, asn in ranked:
        if carrier == "mobile" and asn == 56041:
            continue
        locs.append({"country": "CN", "city": city, "asn": asn, "limit": 1})
        if len(locs) >= 2:
            break
    # Final broad fallback by primary ASN
    if not locs:
        primary_asn = min(asns, key=lambda a: asn_rank.get(a, 50))
        locs.append({"country": "CN", "asn": primary_asn, "limit": 1})
    return locs


def load_targets_from_db(db_path: str) -> list[dict[str, Any]]:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        rows = conn.execute(
            """
            SELECT r.client,
                   c.name,
                   r.carrier,
                   r.ip_version,
                   r.mainland_reachability_ping_task_id,
                   CASE WHEN r.ip_version = 6 THEN c.ipv6 ELSE c.ipv4 END AS ip
            FROM return_route_tasks r
            JOIN clients c ON c.uuid = r.client
            WHERE r.enabled = 1 AND c.hidden = 0
            ORDER BY c.name, r.ip_version, r.id
            """
        ).fetchall()
    finally:
        conn.close()

    grouped: dict[tuple[str, int], dict[str, Any]] = {}
    for uuid, name, carrier, ip_ver, ping_task_id, ip in rows:
        ip_str = (ip or "").strip()
        if not ip_str:
            continue
        key = (uuid, int(ip_ver))
        entry = grouped.setdefault(
            key,
            {
                "uuid": uuid,
                "name": name,
                "ip_version": int(ip_ver),
                "ip": ip_str,
                "tasks": {},
            },
        )
        carrier_key = str(carrier or "").strip().lower()
        if carrier_key in ("telecom", "unicom", "mobile"):
            entry["tasks"][carrier_key] = int(ping_task_id) if ping_task_id else 0
    return list(grouped.values())


def load_json_if_exists(path: str) -> dict[str, Any]:
    p = Path(path)
    if not p.exists():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def atomic_write_json(path: str, data: dict[str, Any]) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o644)
    os.replace(tmp, target)


def infer_carrier_from_probe(probe: dict[str, Any]) -> str | None:
    asn = probe.get("asn")
    for carrier, asns in CARRIER_ASNS.items():
        if asn in asns:
            return carrier
    net = str(probe.get("network") or "").lower()
    if "telecom" in net or "chinanet" in net:
        return "telecom"
    if "unicom" in net:
        return "unicom"
    if "mobile" in net:
        return "mobile"
    return None


def run_batch_measurements(
    jobs: list[tuple[dict[str, Any], list[dict[str, Any]]]],
) -> dict[tuple[str, int], list[dict[str, Any]]]:
    """Create Globalping traceroutes concurrently and poll until finished."""
    pending: list[tuple[str, int, str]] = []
    for target, locations in jobs:
        if not locations:
            continue
        payload = {
            "type": "traceroute",
            "target": target["ip"],
            "measurementOptions": {"protocol": "ICMP"},
            "locations": locations,
        }
        code, headers, body = http_json(f"{GLOBALPING_API}/measurements", payload=payload)
        if code in (200, 202) and isinstance(body, dict) and body.get("id"):
            pending.append((target["uuid"], target["ip_version"], str(body["id"])))
        else:
            err_type = (body.get("error") or {}).get("type") if isinstance(body, dict) else ""
            if code == 422 and err_type == "no_probes_found" and target["ip_version"] == 6:
                continue
            print(
                f"[warn] create failed for {target['name']} v{target['ip_version']}: "
                f"HTTP {code} {str(body)[:180]}",
                file=sys.stderr,
            )

    results: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for _ in range(20):
        if not pending:
            break
        time.sleep(2)
        next_pending: list[tuple[str, int, str]] = []
        for uuid, ip_ver, mid in pending:
            code, _, body = http_json(f"{GLOBALPING_API}/measurements/{mid}")
            if code != 200 or not isinstance(body, dict):
                continue
            if body.get("status") == "in-progress":
                next_pending.append((uuid, ip_ver, mid))
            else:
                results[(uuid, ip_ver)] = body.get("results") or []
        pending = next_pending

    return results


def apply_overrides(
    nodes_out: dict[str, dict[str, Any]],
    targets: list[dict[str, Any]],
    overrides: dict[str, Any],
    now_iso: str,
) -> None:
    """
    Optional overrides format (/opt/lite/data/forward-route-overrides.json):
    {
      "nodes": {
        "<uuid-or-name>": {
          "v4": { "telecom": "CN2 GIA", "unicom": "CUG VIP", "mobile": "CMIN2" },
          "v6": { "telecom": "163" }
        }
      }
    }
    """
    node_overrides = overrides.get("nodes")
    if not isinstance(node_overrides, dict):
        return
    for target in targets:
        uuid = target["uuid"]
        name = target["name"]
        ov = node_overrides.get(uuid) or node_overrides.get(name)
        if not isinstance(ov, dict):
            continue
        stack_key = f"v{target['ip_version']}"
        carrier_map = ov.get(stack_key)
        if not isinstance(carrier_map, dict):
            continue
        node_entry = nodes_out.setdefault(uuid, {"updated_at": now_iso, "tasks": []})
        tasks_by_key: dict[tuple[str, int], dict[str, Any]] = {
            (t["carrier"], t["ip_version"]): t for t in node_entry["tasks"]
        }
        for carrier, forced_line in carrier_map.items():
            c_key = str(carrier).strip().lower()
            line = str(forced_line or "").strip()
            if c_key not in target["tasks"] or not line:
                continue
            tasks_by_key[(c_key, target["ip_version"])] = {
                "ping_task_id": target["tasks"][c_key],
                "carrier": c_key,
                "ip_version": target["ip_version"],
                "line": line,
                "updated_at": now_iso,
                "source": "manual",
            }
        node_entry["tasks"] = sorted(
            tasks_by_key.values(),
            key=lambda x: (x["ip_version"], x["ping_task_id"]),
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Probe forward routes via Globalping")
    parser.add_argument("--db", default=DEFAULT_DB)
    parser.add_argument("--bgp-prefixes", default=DEFAULT_BGP_PREFIXES)
    parser.add_argument("--overrides", default=DEFAULT_OVERRIDES)
    parser.add_argument("--state", default=DEFAULT_STATE)
    parser.add_argument("--publish", default=DEFAULT_PUBLISH)
    parser.add_argument("--dry-run", action="store_true", help="Print output without writing files")
    args = parser.parse_args()

    now = utc_now()
    now_iso = iso_utc(now)

    matcher = PrefixMatcher(args.bgp_prefixes)
    targets = load_targets_from_db(args.db)
    if not targets:
        print("[info] no enabled return_route_tasks targets found", file=sys.stderr)
        return 0

    prev_state = load_json_if_exists(args.state)
    prev_nodes = prev_state.get("nodes") if isinstance(prev_state.get("nodes"), dict) else {}
    overrides = load_json_if_exists(args.overrides)

    cn_probes = fetch_cn_probes()

    # Build primary location list per (ip_version, carrier)
    candidates: dict[tuple[int, str], list[dict[str, Any]]] = {}
    for ip_ver in (4, 6):
        for carrier in ("telecom", "unicom", "mobile"):
            candidates[(ip_ver, carrier)] = build_carrier_candidates(cn_probes, carrier, ip_ver)

    # Pass 1: primary probe for every needed carrier per (target, ip_version)
    pass1_jobs: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []
    for target in targets:
        locs: list[dict[str, Any]] = []
        for carrier in ("telecom", "unicom", "mobile"):
            if carrier not in target["tasks"]:
                continue
            cands = candidates[(target["ip_version"], carrier)]
            if cands:
                locs.append(cands[0])
        pass1_jobs.append((target, locs))

    pass1_results = run_batch_measurements(pass1_jobs)

    # Parse pass 1 & collect missing carriers for pass 2 fallback
    classified: dict[tuple[str, int, str], tuple[str, str]] = {}
    pass2_jobs: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []

    for target in targets:
        key = (target["uuid"], target["ip_version"])
        for item in pass1_results.get(key, []):
            probe = item.get("probe") or {}
            res = item.get("result") or {}
            carrier = infer_carrier_from_probe(probe)
            if not carrier or carrier not in target["tasks"]:
                continue
            city = str(probe.get("city") or "")
            line = classify_forward_hops(
                res.get("hops") or [],
                target["ip"],
                carrier,
                city,
                matcher,
            )
            if line:
                classified[(target["uuid"], target["ip_version"], carrier)] = (line, city)

        retry_locs: list[dict[str, Any]] = []
        for carrier in ("telecom", "unicom", "mobile"):
            if carrier not in target["tasks"]:
                continue
            if (target["uuid"], target["ip_version"], carrier) in classified:
                continue
            cands = candidates[(target["ip_version"], carrier)]
            if len(cands) > 1:
                retry_locs.append(cands[1])
        if retry_locs:
            pass2_jobs.append((target, retry_locs))

    if pass2_jobs:
        pass2_results = run_batch_measurements(pass2_jobs)
        for target, _ in pass2_jobs:
            key = (target["uuid"], target["ip_version"])
            for item in pass2_results.get(key, []):
                probe = item.get("probe") or {}
                res = item.get("result") or {}
                carrier = infer_carrier_from_probe(probe)
                if not carrier or carrier not in target["tasks"]:
                    continue
                if (target["uuid"], target["ip_version"], carrier) in classified:
                    continue
                city = str(probe.get("city") or "")
                line = classify_forward_hops(
                    res.get("hops") or [],
                    target["ip"],
                    carrier,
                    city,
                    matcher,
                )
                if line:
                    classified[(target["uuid"], target["ip_version"], carrier)] = (line, city)

    # Assemble sanitized output (with 24h cache fallback for failed carriers)
    nodes_out: dict[str, dict[str, Any]] = {}
    for target in targets:
        uuid = target["uuid"]
        ip_ver = target["ip_version"]
        node_entry = nodes_out.setdefault(uuid, {"updated_at": now_iso, "tasks": []})
        prev_tasks = {}
        if isinstance(prev_nodes.get(uuid), dict):
            for pt in prev_nodes[uuid].get("tasks") or []:
                if isinstance(pt, dict):
                    prev_tasks[(pt.get("carrier"), pt.get("ip_version"))] = pt

        for carrier in ("telecom", "unicom", "mobile"):
            if carrier not in target["tasks"]:
                continue
            ping_task_id = target["tasks"][carrier]
            hit = classified.get((uuid, ip_ver, carrier))
            if hit:
                line, city = hit
                node_entry["tasks"].append(
                    {
                        "ping_task_id": ping_task_id,
                        "carrier": carrier,
                        "ip_version": ip_ver,
                        "line": line,
                        "probe_city": city,
                        "updated_at": now_iso,
                        "source": "globalping",
                    }
                )
            else:
                # Retain previous valid measurement within 24h to prevent flapping
                prev_item = prev_tasks.get((carrier, ip_ver))
                if prev_item and prev_item.get("line"):
                    prev_ts = parse_iso_utc(prev_item.get("updated_at"))
                    if prev_ts and (now - prev_ts).total_seconds() <= STALE_KEEP_SECONDS:
                        retained = dict(prev_item)
                        retained["ping_task_id"] = ping_task_id
                        node_entry["tasks"].append(retained)

        node_entry["tasks"].sort(key=lambda x: (x["ip_version"], x["ping_task_id"]))

    apply_overrides(nodes_out, targets, overrides, now_iso)

    # Remove nodes with zero resolved tasks
    nodes_out = {k: v for k, v in nodes_out.items() if v.get("tasks")}

    output = {
        "schema_version": 1,
        "updated_at": now_iso,
        "nodes": nodes_out,
    }

    if args.dry_run:
        print(json.dumps(output, ensure_ascii=False, indent=2))
        return 0

    atomic_write_json(args.state, output)
    if args.publish and Path(args.publish).parent.exists():
        atomic_write_json(args.publish, output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

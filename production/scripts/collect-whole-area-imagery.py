#!/usr/bin/env python3
"""Collect a single, screened Sentinel-2 acquisition for the entire field atlas.

Run with production/.research-venv/bin/python. No account or API key is used.
The published geometry is the source of truth; coverage is measured on a 10 m
UTM pixel-centre grid, and transparent pixels never imply a confirmed farm.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

import numpy as np
from PIL import Image
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import Affine, array_bounds, from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject, transform_bounds, transform_geom
from rasterio.windows import Window, from_bounds
from shapely.geometry import shape


ROOT = Path(__file__).resolve().parents[1]
SCOPE_VERSION = "barbigha-shekhpura-10km-v1"
SEARCH_URL = "https://earth-search.aws.element84.com/v1/search"
ITEM_BASE = "https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/"
ASSET_HOST = "sentinel-cogs.s3.us-west-2.amazonaws.com"
UTM = "EPSG:32645"
WEB = "EPSG:3857"
ACCEPTED = [4, 5, 6]
MIN_OBSERVED = 99.9
MIN_SCREENED = 90.0
MAX_CANDIDATES = 8
MAX_TILES = 64
TILE_PIXELS = 512
WEB_RESOLUTION = 11.0  # approximately 10 m on the ground at latitude 25 degrees
MAX_TILE_BYTES = 5 * 1024 * 1024
GDAL_ENV = dict(
    GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
    CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
    GDAL_HTTP_TIMEOUT="45",
    GDAL_HTTP_CONNECTTIMEOUT="15",
    GDAL_HTTP_MAX_RETRY="2",
    GDAL_HTTP_RETRY_DELAY="2",
    GDAL_CACHEMAX=128,
)


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("Unexpected redirect from the Earth Search catalogue")


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_date(value: str) -> datetime:
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("Acquisition times must have a timezone")
    return result.astimezone(timezone.utc)


def sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def write_json(path: Path, value: object) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")
    temporary.replace(path)


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def check_asset_url(value: str) -> str:
    url = urlparse(value)
    if (url.scheme != "https" or url.hostname != ASSET_HOST or url.port
            or url.username or url.password or url.query or url.fragment
            or not url.path.startswith("/sentinel-s2-l2a-cogs/")
            or not url.path.endswith(".tif") or "/../" in url.path):
        raise ValueError("Unsupported Sentinel-2 asset URL")
    return value


def search(scope: dict, now: datetime) -> list[dict]:
    query = {
        "collections": ["sentinel-2-l2a"],
        "intersects": scope,
        "datetime": f"{iso(now - timedelta(days=45))}/{iso(now)}",
        "limit": 100,
        "sortby": [{"field": "properties.datetime", "direction": "desc"}],
    }
    request = Request(SEARCH_URL, data=json.dumps(query).encode(), headers={
        "Content-Type": "application/json", "Accept": "application/geo+json",
        "User-Agent": "HarvestSignal-whole-area-imagery/1.0",
    })
    opener = build_opener(NoRedirects())
    for attempt in range(3):
        try:
            with opener.open(request, timeout=45) as response:
                raw = response.read(15 * 1024 * 1024 + 1)
            if len(raw) > 15 * 1024 * 1024:
                raise ValueError("Catalogue response exceeds the bounded response size")
            payload = json.loads(raw)
            features = payload.get("features", [])
            if not isinstance(features, list) or len(features) > 100:
                raise ValueError("Unexpected catalogue response")
            # The fixed pilot fits one MGRS tile. Reject any truncated catalogue
            # instead of silently claiming a complete newest-first search.
            # Earth Search can emit a next link even when matched == returned.
            matched = payload.get("numberMatched", payload.get("context", {}).get("matched"))
            if ((isinstance(matched, int) and matched > len(features))
                    or (matched is None and len(features) == 100)):
                raise ValueError("Catalogue pagination exceeds this pilot's bounded search")
            return sorted(features, key=lambda f: parse_date(f["properties"]["datetime"]), reverse=True)
        except (HTTPError, URLError, TimeoutError) as exc:
            if attempt == 2:
                raise RuntimeError("Earth Search catalogue is temporarily unavailable") from exc
            time.sleep(2 ** attempt)
    raise AssertionError("Unreachable")


def mask_for(geometry: dict, dimensions: tuple[int, int], grid: Affine) -> np.ndarray:
    return geometry_mask([geometry], out_shape=dimensions, transform=grid,
                         all_touched=False, invert=True)


def coverage(mask: np.ndarray, observed: np.ndarray, screened: np.ndarray) -> dict:
    total = int(np.count_nonzero(mask))
    if total == 0:
        raise ValueError("Empty study-area raster mask")
    obs = int(np.count_nonzero(mask & observed))
    clear = int(np.count_nonzero(mask & screened))
    return {
        "observed_percent": round(100.0 * obs / total, 6),
        "screened_percent": round(100.0 * clear / total, 6),
        "scope_pixels": total, "observed_pixels": obs, "screened_pixels": clear,
    }


def read_acquisition(item: dict, scope_utm: dict, area_utm: list[tuple[str, dict]]) -> dict:
    visual_url = check_asset_url(item["assets"]["visual"]["href"])
    scl_url = check_asset_url(item["assets"]["scl"]["href"])
    with rasterio.Env(**GDAL_ENV), rasterio.open(visual_url) as visual:
        if visual.crs.to_epsg() != 32645 or visual.count < 3 or visual.dtypes[0] != "uint8":
            raise ValueError("Expected a uint8 Sentinel-2 TCI asset in EPSG:32645")
        if not np.allclose(visual.res, [10, 10]) or visual.transform.b or visual.transform.d:
            raise ValueError("Expected an unrotated native 10 m TCI grid")
        raw = from_bounds(*shape(scope_utm).bounds, transform=visual.transform)
        col0, row0 = math.floor(raw.col_off), math.floor(raw.row_off)
        col1 = math.ceil(raw.col_off + raw.width)
        row1 = math.ceil(raw.row_off + raw.height)
        window = Window(col0, row0, col1-col0, row1-row0)
        if col0 < 0 or row0 < 0 or col1 > visual.width or row1 > visual.height:
            raise ValueError("Study-area bounding box is outside the TCI asset")
        if window.width * window.height > 15_000_000:
            raise ValueError("Unexpectedly large study-area grid")
        grid = visual.window_transform(window)
        tci = visual.read([1, 2, 3], window=window)
        native_valid = visual.dataset_mask(window=window) > 0
        with rasterio.open(scl_url) as scl_source:
            if scl_source.crs != visual.crs or not np.allclose(scl_source.res, [20, 20]):
                raise ValueError("Expected a native 20 m SCL asset on the same CRS")
            with WarpedVRT(scl_source, crs=visual.crs, transform=grid,
                           width=tci.shape[2], height=tci.shape[1],
                           resampling=Resampling.nearest) as scl_vrt:
                scl = scl_vrt.read(1)
    scope_mask = mask_for(scope_utm, tci.shape[1:], grid)
    observed = native_valid & (scl != 0) & np.any(tci > 0, axis=0)
    screened = observed & np.isin(scl, ACCEPTED)
    totals = coverage(scope_mask, observed, screened)
    per_area = [{"id": area, **coverage(mask_for(geom, tci.shape[1:], grid), observed, screened)}
                for area, geom in area_utm]
    return {"item": item, "tci": tci, "scl": scl, "grid": grid,
            "scope_mask": scope_mask, "screened": screened & scope_mask,
            "coverage": totals, "per_area": per_area}


def qualifies(result: dict) -> bool:
    return all(c["observed_percent"] >= MIN_OBSERVED and c["screened_percent"] >= MIN_SCREENED
               for c in [result["coverage"], *result["per_area"]])


def export_tiles(result: dict, run: Path, scope: dict) -> tuple[list[dict], dict]:
    scope_web = transform_geom("EPSG:4326", WEB, scope)
    west, south, east, north = shape(scope_web).bounds
    west = math.floor(west / WEB_RESOLUTION) * WEB_RESOLUTION
    north = math.ceil(north / WEB_RESOLUTION) * WEB_RESOLUTION
    width = math.ceil((east-west) / WEB_RESOLUTION)
    height = math.ceil((north-south) / WEB_RESOLUTION)
    grid = from_origin(west, north, WEB_RESOLUTION, WEB_RESOLUTION)
    if math.ceil(width / TILE_PIXELS) * math.ceil(height / TILE_PIXELS) > MAX_TILES:
        raise ValueError("Whole-area mosaic exceeds the 64-tile budget")
    web_scope = mask_for(scope_web, (height, width), grid)
    rgba = np.zeros((4, height, width), dtype="uint8")
    native = np.concatenate([result["tci"], (result["screened"] * 255).astype("uint8")[None]], axis=0)
    for band in range(4):
        reproject(native[band], rgba[band], src_transform=result["grid"], src_crs=UTM,
                  dst_transform=grid, dst_crs=WEB, resampling=Resampling.nearest,
                  num_threads=2)
    rgba[3, ~web_scope] = 0
    rgba[:3, rgba[3] == 0] = 0
    # All web-grid pixels belong to exactly one tile. This validates coverage
    # independently from the smaller clear-pixel total after SCL masking.
    seen = np.zeros((height, width), dtype="uint8")
    tiles = []
    alpha_pixels = 0
    for row in range(0, height, TILE_PIXELS):
        for col in range(0, width, TILE_PIXELS):
            end_row, end_col = min(height, row+TILE_PIXELS), min(width, col+TILE_PIXELS)
            region = np.s_[row:end_row, col:end_col]
            if not np.any(web_scope[region]):
                continue
            tile_id = f"r{row // TILE_PIXELS:02d}-c{col // TILE_PIXELS:02d}"
            file = run / f"{tile_id}.png"
            pixels = np.moveaxis(rgba[:, row:end_row, col:end_col], 0, -1)
            Image.fromarray(pixels).save(file, optimize=True)
            data = file.read_bytes()
            if len(data) > MAX_TILE_BYTES:
                raise ValueError("An imagery tile exceeds the 5 MiB limit")
            with Image.open(file) as check:
                restored = np.asarray(check)
                if check.mode != "RGBA" or not np.array_equal(restored, pixels):
                    raise ValueError("PNG round-trip validation failed")
            tile_grid = grid * Affine.translation(col, row)
            bounds = array_bounds(end_row-row, end_col-col, tile_grid)
            bbox = transform_bounds(WEB, "EPSG:4326", *bounds, densify_pts=21)
            seen[region] += 1
            alpha_pixels += int(np.count_nonzero(pixels[:, :, 3]))
            tiles.append({
                "id": tile_id, "file": file.name, "bounds_wgs84": list(bbox),
                "sha256": sha256(data), "size_bytes": len(data),
                "width": end_col-col, "height": end_row-row,
                "scope_pixels": int(np.count_nonzero(web_scope[region])),
                "screened_pixels": int(np.count_nonzero(pixels[:, :, 3])),
            })
    if not tiles or len(tiles) > MAX_TILES or not np.all(seen[web_scope] == 1):
        raise ValueError("Tile partitions have missing or duplicate study-area pixels")
    if alpha_pixels != int(np.count_nonzero(rgba[3])) or np.any(rgba[3, ~web_scope]):
        raise ValueError("Tile alpha coverage validation failed")
    # A convenient local-only overview is never part of the uploaded tile set.
    preview = Image.fromarray(np.moveaxis(rgba, 0, -1))
    preview.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
    preview.save(run / "overview.png")
    return tiles, {
        "all_scope_pixels_tiled_exactly_once": True,
        "png_round_trips_verified": True,
        "web_scope_pixels": int(np.count_nonzero(web_scope)),
        "web_screened_pixels": alpha_pixels,
        "web_mask_pixel_rule": "Pixel centre inside the exact scope geometry",
        "web_crs": WEB, "web_pixel_size_m": WEB_RESOLUTION,
        "web_grid_width": width, "web_grid_height": height,
        "web_grid_transform": list(grid)[:6],
        "native_scope_pixels": result["coverage"]["scope_pixels"],
        "native_screened_pixels": result["coverage"]["screened_pixels"],
    }


def collect(args: argparse.Namespace) -> dict:
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    index = json.loads((ROOT / "public/field-atlas/scan-index.json").read_text())
    scope = index["scope_geometry"]
    scope_utm = transform_geom("EPSG:4326", UTM, scope)
    scope_shape = shape(scope_utm)
    area_utm = [(a["id"], transform_geom("EPSG:4326", UTM, a["geometry"])) for a in index["areas"]]
    if {area for area, _ in area_utm} != {"barbigha", "shekhpura"}:
        raise ValueError("Unexpected atlas study-area IDs")
    if abs(scope_shape.area / 1e6 - 564.1452865) > 0.01:
        raise ValueError("Study scope has changed; update the version and collection policy explicitly")
    current = None
    if args.current_manifest:
        current = json.loads(args.current_manifest.read_text())
        if current.get("scope_version") != SCOPE_VERSION:
            raise ValueError("Current manifest has a different study scope")
        current_date = parse_date(current["acquired_at"])
        if current_date > now:
            raise ValueError("Current manifest has a future acquisition time")
    else:
        current_date = datetime.min.replace(tzinfo=timezone.utc)
    items = search(scope, now)
    checks = []
    selected = None
    read_failures = 0
    processed = 0
    for item in items:
        date = parse_date(item["properties"]["datetime"])
        if date > now or date <= current_date:
            continue
        if item.get("collection") != "sentinel-2-l2a" or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", item["id"]):
            raise ValueError("Unexpected catalogue item identity")
        footprint = shape(transform_geom("EPSG:4326", UTM, item["geometry"]))
        geometric = 100 * scope_shape.intersection(footprint).area / scope_shape.area
        if geometric < MIN_OBSERVED:
            checks.append({"id": item["id"], "outcome": "partial_footprint",
                           "geometric_coverage_percent": round(geometric, 6)})
            continue
        if processed >= MAX_CANDIDATES:
            break
        processed += 1
        log(f"Screening {item['id']} over the complete study area")
        try:
            result = read_acquisition(item, scope_utm, area_utm)
        except (ValueError, rasterio.errors.RasterioError, OSError) as exc:
            read_failures += 1
            checks.append({"id": item["id"], "outcome": "read_failed", "reason": type(exc).__name__})
            log(f"Could not screen {item['id']}: {type(exc).__name__}")
            continue
        passed = qualifies(result)
        checks.append({"id": item["id"], "outcome": "selected" if passed else "below_quality_threshold",
                       "coverage": result["coverage"], "per_area": result["per_area"]})
        log(f"Observed {result['coverage']['observed_percent']:.3f}%; screened {result['coverage']['screened_percent']:.3f}%")
        if passed:
            selected = result
            break
        del result
    report = {"checked_at": iso(now), "catalogue_item_count": len(items),
              "candidate_limit": MAX_CANDIDATES, "screened_acquisitions": processed,
              "read_failures": read_failures, "checks": checks}
    if selected is None:
        report["status"] = "unchanged" if current else "unavailable"
        report["reason"] = "No newer single acquisition passed full-area quality thresholds" if current else "No acquisition passed full-area quality thresholds"
        write_json(output / "last-check.json", report)
        if read_failures:
            raise RuntimeError("One or more newer acquisitions could not be screened; existing imagery was retained")
        if not current:
            raise RuntimeError(report["reason"])
        return {"status": "unchanged", "manifest_path": str(args.current_manifest.resolve()),
                "id": current["id"], "reason": report["reason"], "report_path": str(output / "last-check.json")}
    item = selected["item"]
    acquired = parse_date(item["properties"]["datetime"])
    run_id = f"s2-{acquired.strftime('%Y%m%dT%H%M%S').lower()}-{item['id'].lower().replace('_', '-')}-v1"
    run = output / run_id
    # A previously completed run is immutable and reusable. Revalidate all bytes
    # before returning it, including when retrying an interrupted upload.
    if (run / "manifest.json").exists():
        manifest = json.loads((run / "manifest.json").read_text())
        if manifest.get("scope_version") != SCOPE_VERSION or manifest.get("acquired_at") != iso(acquired):
            raise ValueError("Existing run manifest does not match this acquisition")
        for tile in manifest["tiles"]:
            data = (run / tile["file"]).read_bytes()
            if sha256(data) != tile["sha256"] or len(data) != tile["size_bytes"]:
                raise ValueError("Existing run tile failed integrity validation")
    else:
        staging = output / (run_id + ".partial")
        if staging.exists():
            shutil.rmtree(staging)
        staging.mkdir()
        tiles, validation = export_tiles(selected, staging, scope)
        cov = selected["coverage"]
        manifest = {
            "schema_version": 1, "scope_version": SCOPE_VERSION, "id": run_id,
            "acquired_at": iso(acquired), "collected_at": iso(now),
            "source": "Copernicus Sentinel-2 L2A / Earth Search",
            "source_items": [{"id": item["id"], "url": ITEM_BASE + item["id"], "acquired_at": iso(acquired)}],
            "native_resolution_m": 10, "scl_resolution_m": 20,
            "accepted_scl_classes": ACCEPTED,
            "coverage": {"scope_km2": round(scope_shape.area / 1e6, 7), **cov, "per_area": selected["per_area"]},
            "selection_note": "Newest successfully screened single acquisition within the previous 45 days passing at least 99.9% observed and 90% SCL-screened coverage across the whole scope and each study area. No acquisition dates are mixed. Transparent pixels failed screening or fall outside the study scope.",
            "tiles": tiles,
            "scope_sha256": sha256(json.dumps(scope, sort_keys=True, separators=(",", ":")).encode()),
            "attribution": f"Contains modified Copernicus Sentinel data ({acquired.year}); Earth Search by Element 84.",
            "display": "Provider uint8 TCI true-colour display, nearest-neighbour reprojection. SCL 4 vegetation, 5 bare soils or built surfaces, 6 water. No quantitative reflectance correction or NDVI is inferred from these display images.",
            "coverage_method": "Pixel-centre rasterization of exact study geometry on the native 10 m TCI grid in EPSG:32645. Observed means nonzero TCI, valid source mask and nonzero SCL. Screened means observed and SCL in 4, 5 or 6. SCL is sampled from its native 20 m grid using nearest neighbours. This is an image-usability screen, not a farm or crop accuracy score.",
            "validation": validation,
        }
        write_json(staging / "manifest.json", manifest)
        write_json(staging / "source-item.json", item)
        write_json(staging / "collection-report.json", report)
        if run.exists():
            raise ValueError("An incomplete destination run already exists")
        staging.rename(run)
    report.update(status="updated", id=run_id, manifest_path=str(run / "manifest.json"))
    write_json(output / "last-check.json", report)
    return {"status": "updated", "id": run_id, "manifest_path": str(run / "manifest.json"),
            "acquired_at": manifest["acquired_at"], "coverage": manifest["coverage"],
            "tile_count": len(manifest["tiles"]), "total_tile_bytes": sum(t["size_bytes"] for t in manifest["tiles"]),
            "report_path": str(output / "last-check.json")}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "work/whole-area-imagery")
    parser.add_argument("--current-manifest", type=Path)
    args = parser.parse_args()
    try:
        result = collect(args)
    except Exception as exc:
        # Catalogue/network failures can occur before collect() writes a report.
        # Persist a fresh failure check without changing any completed acquisition.
        args.output.mkdir(parents=True, exist_ok=True)
        write_json(args.output / "last-check.json", {
            "checked_at": iso(datetime.now(timezone.utc)), "status": "failed",
            "reason": "Collection could not complete; previously published imagery is retained",
            "error_type": type(exc).__name__,
        })
        print(json.dumps({"status": "failed", "error": str(exc)}, separators=(",", ":")), flush=True)
        return 1
    print(json.dumps(result, separators=(",", ":")), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())

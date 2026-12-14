"""Keep newly released characters/weapons visible while wiki listings catch up."""

import argparse
import io
import json
from pathlib import Path

import requests
from PIL import Image

from beta_files import ARTIFACT_SLOT_LOCAL_SUFFIX
from codedump import write_data
from ts_reader import load_ts_data


def complete_released_catalog(root: Path, *, cached_sources: bool = False) -> None:
    resources = load_ts_data(str(root), include_beta=False)
    beta = load_ts_data(str(root), include_beta=True)
    names = resources.pop("i18nGameData")
    game = root / "src/generated/catalog"
    version = None

    def released_version() -> str:
        nonlocal version
        if version is None:
            response = requests.get("https://api.lunaris.moe/data/version.json", timeout=30)
            response.raise_for_status()
            version = next(v for v in response.json()["versions"] if v.endswith(".0"))
        return version

    for section, prefix, stats_file in (
        ("characters", "character", "character_stats.json"),
        ("weapons", "weapon", "weapon_stats.json"),
    ):
        stats = json.loads((game / stats_file).read_bytes())
        localized = {}
        for lang in ("en", "zh"):
            files = (
                [f"character_4_{lang}.json", f"character_5_{lang}.json"]
                if prefix == "character"
                else [f"weapon_{lang}.json"]
            )
            localized[lang] = {}
            for filename in files:
                localized[lang].update(json.loads((game / filename).read_bytes()))
        current = {row["id"] for row in resources[section]}
        candidates = {row["id"]: row for row in beta[section]}
        for identifier in stats:
            candidates.setdefault(
                identifier, {"id": identifier, "imagePath": f"/{prefix}/{identifier}.webp"}
            )
        for row in candidates.values():
            identifier = row["id"]
            if (
                identifier in current
                or identifier not in stats
                or identifier not in localized["en"]
                or (prefix == "weapon" and stats[identifier]["rarity"] < 3)
            ):
                continue
            # Only promote data that the formal source actually exported. This
            # also survives beta cleanup before the wiki listing catches up.
            en = localized["en"][identifier]
            zh = localized["zh"][identifier]
            asset = root / "public" / row["imagePath"].lstrip("/")
            if not cached_sources:
                numeric_id = str(en["id"])
                if prefix == "character" and int(numeric_id) < 10000000:
                    numeric_id = str(10000000 + int(numeric_id))
                kind = "char" if prefix == "character" else "weapon"
                response = requests.get(
                    f"https://api.lunaris.moe/data/{released_version()}/en/{kind}/{numeric_id}.json",
                    timeout=30,
                )
                response.raise_for_status()
                detail = response.json()
                actual_name = detail["info"]["name"] if prefix == "character" else detail["name"]
                if actual_name != en["name"]:
                    raise ValueError(f"Released artwork identity mismatch for {identifier}")
                icon = detail["icons"]["forward"] if prefix == "character" else detail["weaponIcon"]
                folder = "avataricon" if prefix == "character" else "weaponicon"
                url = f"https://api.lunaris.moe/data/assets/{folder}/{icon}.webp"
                response = requests.get(url, timeout=30)
                response.raise_for_status()
                with Image.open(io.BytesIO(response.content)) as image:
                    image.verify()
                asset.parent.mkdir(parents=True, exist_ok=True)
                asset.write_bytes(response.content)
                print(f"Verified promoted release artwork: {identifier} {url}")
            with Image.open(asset) as image:
                image.verify()
            resources[section].insert(
                0,
                {
                    "id": identifier,
                    "rarity": stats[identifier]["rarity"],
                    "imagePath": row["imagePath"],
                },
            )
            names[section][identifier] = {"en": en["name"], "zh": zh["name"]}
            current.add(identifier)
            print(f"Promoted formal-source catalog entry: {identifier}")
    # Reviewed CNREL 7.3 additions. Do not promote the unrelated legacy sets
    # that remain in the formal tables but have never been obtainable.
    artifact_en = json.loads((game / "artifact_en.json").read_bytes())
    artifact_zh = json.loads((game / "artifact_zh.json").read_bytes())
    current = {row["id"] for row in resources["artifacts"]}
    for identifier in ("artifact_15049", "artifact_15050"):
        if identifier in current or identifier not in artifact_en:
            continue
        en = artifact_en[identifier]
        zh = artifact_zh[identifier]
        pieces = None
        if not cached_sources:
            response = requests.get(
                f"https://api.lunaris.moe/data/{released_version()}/en/artifact/{en['id']}.json",
                timeout=30,
            )
            response.raise_for_status()
            info = response.json()["info"]
            if info["setName"] != en["name"]:
                raise ValueError(f"Released artwork identity mismatch for {identifier}")
            pieces = info["pieces"]
        paths = {}
        for slot, suffix in ARTIFACT_SLOT_LOCAL_SUFFIX.items():
            path = f"/artifact/{identifier}{suffix}.webp"
            asset = root / "public" / path.lstrip("/")
            if pieces is not None:
                icon = pieces[slot]["icon"]
                url = f"https://api.lunaris.moe/data/assets/artifacts/{icon}.webp"
                response = requests.get(url, timeout=30)
                response.raise_for_status()
                with Image.open(io.BytesIO(response.content)) as image:
                    image.verify()
                asset.write_bytes(response.content)
                print(f"Verified promoted release artwork: {identifier}/{slot} {url}")
            with Image.open(asset) as image:
                image.verify()
            paths[slot] = path
        resources["artifacts"].insert(
            0, {"id": identifier, "rarity": en["rarity"], "imagePaths": paths}
        )
        names["artifacts"][identifier] = {"en": en["name"], "zh": zh["name"]}
        print(f"Promoted reviewed formal-source artifact: {identifier}")
    write_data(
        resources["characters"],
        resources["artifacts"],
        resources["weapons"],
        resources["artifactHalfSets"],
        resources["elementResources"],
        resources["weaponTypeResources"],
        names,
        details=False,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cached-sources", action="store_true")
    args = parser.parse_args()
    complete_released_catalog(
        Path(__file__).resolve().parent.parent, cached_sources=args.cached_sources
    )

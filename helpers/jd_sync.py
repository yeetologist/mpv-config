"""Keep the mpv resolvers' upstream facts in step with the JDownloader mirror.

The resolvers are ports of JDownloader plugins, so the authoritative answer to "did a host
change its domains / API version?" is the mirror at

    D:\\Documents\\Github\\jdownloader_mirror      (git remote: .../jdownloader_mirror)

This tool extracts only the *declarative* facts - plugin domain lists, the Bunkr main and
dead-domain sets, the AllDebrid API base - and rewrites the generated blocks the helpers
keep between JD-SYNC markers. Scraper logic, regexes and endpoints are deliberately left
alone: those need a human reading the diff of the Java file, not a sed.

Exit codes: 0 = in sync (or applied), 1 = drift found with --check, 2 = error.

Usage:
    python helpers/jd_sync.py --check              # report drift, change nothing
    python helpers/jd_sync.py --apply              # rewrite generated blocks
    python helpers/jd_sync.py --pull --apply       # fetch upstream first
    python helpers/jd_sync.py --json --check       # machine-readable report
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path

DEFAULT_MIRROR = r"D:\Documents\Github\jdownloader_mirror"
DEFAULT_MPV = os.path.join(os.environ.get("APPDATA", ""), "mpv")
PLUGINS = "svn_trunk/src/jd/plugins"

# key -> (java file under PLUGINS, humans-readable label)
SOURCES = {
    "bunkr": ("decrypter/BunkrAlbum.java", "Bunkr"),
    "fileditch": ("hoster/FileDitchCom.java", "FileDitch"),
    "filester": ("hoster/FilesterMe.java", "Filester"),
    "gofile": ("hoster/GofileIo.java", "Gofile"),
    "pixeldrain": ("hoster/PixeldrainCom.java", "Pixeldrain"),
    "saint": ("hoster/SaintTo.java", "Saint/turbo.cr"),
    "cyberfile": ("hoster/CyberfileSu.java", "Cyberfile"),
    "dood": ("hoster/DoodstreamCom.java", "DoodStream"),
    "lulustream": ("hoster/LulustreamCom.java", "LuluStream"),
    "alldebrid": ("hoster/AllDebridCom.java", "AllDebrid"),
}


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="ignore")


def _line_of(text: str, needle: str) -> int | None:
    index = text.find(needle)
    return text.count("\n", 0, index) + 1 if index >= 0 else None


def _first_domain_array(text: str) -> list[str]:
    """The first `new String[] { "a", "b" }` literal - every plugin's getPluginDomains()."""
    match = re.search(r"new\s+String\[\]\s*\{([^}]*)\}", text, re.DOTALL)
    if not match:
        return []
    return re.findall(r'"([^"]+)"', match.group(1))


def _array_inside_method(text: str, method: str) -> list[str]:
    start = text.find(method)
    if start < 0:
        return []
    segment = text[start:start + 4000]
    match = re.search(r"new\s+String\[\]\s*\{([^}]*)\}", segment, re.DOTALL)
    if not match:
        return []
    return re.findall(r'"([^"]+)"', match.group(1))


def _adds_inside_method(text: str, method: str) -> list[str]:
    """`list.add("x")` calls inside one method - getDeadDomains() builds an ArrayList."""
    start = text.find(method)
    if start < 0:
        return []
    end = text.find("\n    }", start)
    segment = text[start:end if end > start else start + 4000]
    return re.findall(r'\.add\(\s*"([^"]+)"\s*\)', segment)


def _string_constant(text: str, name: str) -> str | None:
    match = re.search(name + r'\s*=\s*"([^"]+)"', text)
    return match.group(1) if match else None


def extract_facts(mirror: Path) -> dict:
    """Read the JD sources and return the facts this project depends on."""
    base = mirror / PLUGINS
    facts: dict = {"sources": {}, "drift_notes": []}

    def load(key: str) -> str | None:
        rel, _label = SOURCES[key]
        path = base / rel
        if not path.is_file():
            facts["drift_notes"].append(f"{rel} missing from the mirror")
            return None
        text = _read(path)
        facts["sources"][key] = {"file": rel, "checked": True}
        return text

    bunkr = load("bunkr")
    if bunkr:
        facts["bunkr"] = {
            "main_domain": _string_constant(bunkr, "MAIN_BUNKR_DOMAIN"),
            "album_domains": sorted(set(_array_inside_method(bunkr, "getPluginDomains"))),
            "dead_domains": sorted(set(_array_inside_method(bunkr, "getDeadDomains"))),
            "line_main": _line_of(bunkr, "MAIN_BUNKR_DOMAIN"),
        }

    for key in ("fileditch", "filester", "gofile", "pixeldrain", "saint", "cyberfile", "dood"):
        text = load(key)
        if text:
            facts[key] = {"domains": sorted(set(_first_domain_array(text)))}

    alldebrid = load("alldebrid")
    if alldebrid:
        facts["alldebrid"] = {
            "api_base": _string_constant(alldebrid, "api_base_v_41"),
            "api_base_old": _string_constant(alldebrid, "api_base_v_40"),
            "line_api_base": _line_of(alldebrid, "api_base_v_41"),
        }

    lulustream = load("lulustream")
    if lulustream:
        facts["lulustream"] = {
            "domains": sorted(set(_first_domain_array(lulustream))),
            "dead_domains": sorted(set(_array_inside_method(lulustream, "getDeadDomains")
                                       or _adds_inside_method(lulustream, "getDeadDomains"))),
        }
    return facts


BLOCK_START = "# >>> JD-SYNC: {key} (generated from {source}; run helpers/jd_sync.py --apply)"
BLOCK_END = "# <<< JD-SYNC: {key}"


def _render_block(key: str, source: str, body: str) -> str:
    return f"{BLOCK_START.format(key=key, source=source)}\n{body.rstrip()}\n{BLOCK_END.format(key=key)}"


def _python_set(name: str, values: list[str]) -> str:
    if not values:
        return f"{name} = set()"
    inner = ",\n".join(f"    {v!r}" for v in values)
    return f"{name} = {{\n{inner},\n}}"


def _sub_block(text: str, key: str, source: str, body: str) -> tuple[str, bool]:
    """Replace (or insert) one generated block. Returns (new_text, changed)."""
    pattern = re.compile(
        re.escape(BLOCK_START.format(key=key, source=source).split("(generated")[0])
        + r".*?"
        + re.escape(BLOCK_END.format(key=key)),
        re.DOTALL,
    )
    block = _render_block(key, source, body)
    if pattern.search(text):
        new_text = pattern.sub(lambda _m: block, text, count=1)
        return new_text, new_text != text
    return text, False


def apply_facts(facts: dict, mpv_dir: Path) -> list[str]:
    """Rewrite the generated blocks; returns the list of files touched."""
    changed: list[str] = []

    bunkr = facts.get("bunkr") or {}
    if bunkr.get("album_domains"):
        body = "\n".join([
            f"MAIN_BUNKR_DOMAIN = {bunkr['main_domain']!r}",
            _python_set("BUNKR_ALBUM_DOMAINS", bunkr["album_domains"]),
            _python_set("DEAD_BUNKR_DOMAINS", bunkr["dead_domains"]),
        ])
        for name in ("bunkr_resolver.py", "folder_resolver.py"):
            path = mpv_dir / "helpers" / name
            if not path.is_file():
                continue
            text = _read(path)
            new_text, did_change = _sub_block(text, "bunkr", SOURCES["bunkr"][0], body)
            if did_change:
                path.write_text(new_text, encoding="utf-8")
                changed.append(f"helpers/{name}")

    saint = (facts.get("saint") or {}).get("domains") or []
    if saint:
        path = mpv_dir / "helpers" / "turbocr_resolver.py"
        if path.is_file():
            text = _read(path)
            new_text, did_change = _sub_block(text, "saint", SOURCES["saint"][0], _python_set("SUPPORTED_DOMAINS", saint))
            if did_change:
                path.write_text(new_text, encoding="utf-8")
                changed.append("helpers/turbocr_resolver.py")

    dood = (facts.get("dood") or {}).get("domains") or []
    if dood:
        path = mpv_dir / "helpers" / "dood_resolver.py"
        if path.is_file():
            text = _read(path)
            new_text, did_change = _sub_block(text, "dood", SOURCES["dood"][0], _python_set("SUPPORTED_DOMAINS", dood))
            if did_change:
                path.write_text(new_text, encoding="utf-8")
                changed.append("helpers/dood_resolver.py")

    pixeldrain = (facts.get("pixeldrain") or {}).get("domains") or []
    if pixeldrain:
        pattern = _pixeldrain_regex(pixeldrain)
        path = mpv_dir / "helpers" / "folder_resolver.py"
        if path.is_file():
            text = _read(path)
            body = (
                "# eu.cc is this setup's own 6 GB-limit mirror, not a JDownloader domain\n"
                f"PIXELDRAIN_DOMAINS_RE = {pattern!r}"
            )
            new_text, did_change = _sub_block(text, "pixeldrain", SOURCES["pixeldrain"][0], body)
            if did_change:
                path.write_text(new_text, encoding="utf-8")
                changed.append("helpers/folder_resolver.py")

    alldebrid = facts.get("alldebrid") or {}
    if alldebrid.get("api_base"):
        path = mpv_dir / "helpers" / "alldebrid_resolver.py"
        if path.is_file():
            text = _read(path)
            body = f"ALLDEBRID_API_BASE = {alldebrid['api_base']!r}"
            new_text, did_change = _sub_block(text, "alldebrid", SOURCES["alldebrid"][0], body)
            if did_change:
                path.write_text(new_text, encoding="utf-8")
                changed.append("helpers/alldebrid_resolver.py")

    lulustream = facts.get("lulustream") or {}
    if lulustream.get("domains"):
        path = mpv_dir / "helpers" / "lulustream_resolver.py"
        if path.is_file():
            body = "\n".join([
                _python_set("SUPPORTED_DOMAINS", lulustream["domains"]),
                _python_set("DEAD_DOMAINS", lulustream.get("dead_domains") or []),
            ])
            text = _read(path)
            new_text, did_change = _sub_block(text, "lulustream", SOURCES["lulustream"][0], body)
            if did_change:
                path.write_text(new_text, encoding="utf-8")
                changed.append("helpers/lulustream_resolver.py")

    return sorted(set(changed))


def _pixeldrain_regex(domains: list[str]) -> str:
    """`pixeldrain.com|...` -> the alternation the helper uses, plus the eu.cc mirror."""
    hosts = []
    for domain in domains:
        if domain.startswith("pixeldra.in") or domain == "pixeldra.in":
            hosts.append(r"pixeldra\.in")
            continue
        hosts.append(re.escape(domain).replace(r"\.", r"\."))
    hosts.append(r"pixeldrain\.eu\.cc")
    return "(?:" + "|".join(dict.fromkeys(hosts)) + ")"


def report(facts: dict, mpv_dir: Path) -> list[str]:
    """Compare JD facts with what the helpers currently contain."""
    problems: list[str] = []
    bunkr_helper = mpv_dir / "helpers" / "bunkr_resolver.py"
    if bunkr_helper.is_file() and facts.get("bunkr"):
        text = _read(bunkr_helper)
        main = re.search(r"MAIN_BUNKR_DOMAIN = '([^']+)'", text)
        if main and facts["bunkr"].get("main_domain") and main.group(1) != facts["bunkr"]["main_domain"]:
            problems.append(
                f"bunkr: helper main domain {main.group(1)!r} != JD {facts['bunkr']['main_domain']!r}"
            )
        album_block = re.search(r"BUNKR_ALBUM_DOMAINS = \{(.*?)\}", text, re.DOTALL)
        if album_block:
            have = set(re.findall(r"'([^']+)'", album_block.group(1)))
            want = set(facts["bunkr"].get("album_domains") or [])
            missing = sorted(want - have)
            extra = sorted(have - want)
            if missing:
                problems.append(f"bunkr: {len(missing)} JD album domain(s) missing ({', '.join(missing[:5])}…)")
            if extra:
                problems.append(f"bunkr: {len(extra)} local domain(s) not in JD ({', '.join(extra[:5])}…)")

    tur = mpv_dir / "helpers" / "turbocr_resolver.py"
    if tur.is_file() and (facts.get("saint") or {}).get("domains"):
        have = set(re.findall(r"'([^']+)'", (_read(tur).split("SUPPORTED_DOMAINS =", 1) + [""])[1].split("}", 1)[0]))
        want = set(facts["saint"]["domains"])
        if want - have:
            problems.append(f"saint: JD domain(s) missing ({', '.join(sorted(want - have))})")

    dood_helper = mpv_dir / "helpers" / "dood_resolver.py"
    if dood_helper.is_file() and (facts.get("dood") or {}).get("domains"):
        have = set(re.findall(r"'([^']+)'", (_read(dood_helper).split("SUPPORTED_DOMAINS =", 1) + [""])[1].split("}", 1)[0]))
        want = set(facts["dood"]["domains"])
        if want - have:
            problems.append(f"dood: JD domain(s) missing ({', '.join(sorted(want - have))})")

    ad = mpv_dir / "helpers" / "alldebrid_resolver.py"
    if ad.is_file() and facts.get("alldebrid", {}).get("api_base"):
        match = re.search(r"ALLDEBRID_API_BASE = '([^']+)'", _read(ad))
        configured = match.group(1) if match else ""
        if configured != facts["alldebrid"]["api_base"]:
            problems.append(
                f"alldebrid: helper api base {configured or '(missing)'} != JD {facts['alldebrid']['api_base']}"
            )
    return problems


def pull_mirror(mirror: Path) -> tuple[bool, str]:
    """Fast-forward the mirror, keeping the local YetiShare pagination patch."""
    if not (mirror / ".git").exists():
        return False, "not a git checkout"
    command = ["git", "-c", "rebase.autoStash=true", "pull", "--rebase", "--autostash", "--ff", "--quiet"]
    try:
        done = subprocess.run(command, check=False, cwd=mirror, capture_output=True, text=True, timeout=300)
    except Exception as exc:
        return False, f"git pull failed: {exc}"
    if done.returncode != 0:
        lines = (done.stderr or done.stdout or "").strip().splitlines()
        return False, lines[-1] if lines else "git pull failed"
    head = subprocess.run(["git", "log", "-1", "--oneline"], check=False, cwd=mirror, capture_output=True, text=True)
    return True, head.stdout.strip()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="jd_sync", description=__doc__.splitlines()[0])
    parser.add_argument("--mirror", default=os.environ.get("JD_MIRROR", DEFAULT_MIRROR))
    parser.add_argument("--mpv", default=os.environ.get("MPV_HOME_DIR", DEFAULT_MPV))
    parser.add_argument("--check", action="store_true", help="report drift, change nothing")
    parser.add_argument("--apply", action="store_true", help="rewrite generated blocks")
    parser.add_argument("--pull", action="store_true", help="git pull the mirror first")
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    args = parser.parse_args(argv)
    if not args.check and not args.apply:
        args.check = True

    mirror = Path(args.mirror)
    mpv_dir = Path(args.mpv)
    result: dict = {"mirror": str(mirror), "pulled": None, "applied": [], "drift": [], "errors": []}

    if not (mirror / PLUGINS).is_dir():
        result["errors"].append(f"mirror not found at {mirror / PLUGINS}")
        print(json.dumps(result) if args.json else result["errors"][0])
        return 2

    if args.pull:
        ok, detail = pull_mirror(mirror)
        result["pulled"] = {"ok": ok, "detail": detail}

    facts = extract_facts(mirror)
    result["drift"] = report(facts, mpv_dir)
    result["facts"] = {k: v for k, v in facts.items() if k != "sources"}

    if args.apply:
        result["applied"] = apply_facts(facts, mpv_dir)
        result["drift"] = report(extract_facts(mirror), mpv_dir) if result["applied"] else result["drift"]

    if args.json:
        print(json.dumps(result, indent=2, sort_keys=True))
    else:
        head = "jd_sync: " + ("upstream pulled, " if args.pull else "")
        print(head + f"{len(result['drift'])} drift item(s), {len(result['applied'])} file(s) updated")
        for item in result["drift"]:
            print("  DRIFT  " + item)
        for item in result["applied"]:
            print("  WROTE  " + item)
        for item in result["errors"]:
            print("  ERROR  " + item)

    if result["errors"]:
        return 2
    return 1 if result["drift"] and not args.apply else 0


if __name__ == "__main__":
    raise SystemExit(main())
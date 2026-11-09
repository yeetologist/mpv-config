"""Cron entry point: keep the resolvers in step with the JDownloader mirror.

Runs every 3 days at 21:30 (created via Hermes cron, no_agent: its stdout is the message):

  1. fast-forward the mirror (autostash keeps the local YetiShare pagination patch),
  2. rewrite the JD-SYNC generated blocks (Bunkr domains, Saint domains, Pixeldrain host
     regex, AllDebrid API base),
  3. commit the result in this config's git repo, so every upstream change is one reviewable
     diff that can be reverted with `git revert`,
  4. print a short report - and NOTHING when upstream did not move, so a quiet tick stays
     quiet instead of pinging every three days.

Anything the script cannot safely rewrite (a new mirror domain for FileDitch, a changed
endpoint, a new AllDebrid status code) is printed as a NOTE for a human to port.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import jd_sync  # noqa: E402  (sibling module, path set above)

MPV_DIR = Path(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MIRROR = Path(os.environ.get("JD_MIRROR", jd_sync.DEFAULT_MIRROR))

# Where each plugin's domains must show up for playback to keep working. Used only to raise
# a NOTE: a domain can be covered by a generic pattern instead of a literal, so this is a
# "go read the diff" signal, never an automatic edit.
PLUGIN_FILES = {
    "fileditch": ("helpers/fileditch_resolver.py", "scripts/fileditch-resolver.lua"),
    "filester": ("helpers/filester_resolver.py", "scripts/filester-resolver.lua"),
    "gofile": ("helpers/gofile_resolver.py", "scripts/gofile-resolver.lua"),
    "cyberfile": ("helpers/cyberfile_resolver.py", "scripts/cyberfile-resolver.lua"),
    "pixeldrain": ("helpers/folder_resolver.py", "scripts/pixeldrain-eu-resolver.lua"),
}


def git(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=MPV_DIR, capture_output=True, text=True, timeout=120)


def _covered(plugin: str, domain: str, blob: str) -> bool:
    """Whether *domain* is represented in *blob* literally or inside a generated alternation.

    Regex literals carry escaped dots (``pixeldrain`` + a backslash-escaped dot), and the
    the TLDs, so compare against a backslash-stripped copy rather than raw bytes.
    """
    plain = blob.replace("\\", "").replace("%", "")
    if domain.lower() in plain:
        return True
    if plugin == "pixeldrain" and domain.startswith("pixeldrain."):
        grouped = re.search(r"pixeldrain\.\(\?:([^)]*)\)", plain)
        if grouped:
            return domain.split(".", 1)[1] in grouped.group(1).split("|")
    # Lua patterns spell a host as ``fileditch[%w]*%..-`` (no literal domain), so accept a
    # match on the registrable label: ``new.fileditch.com`` -> ``fileditch``.
    labels = domain.split(".")
    return len(labels) >= 2 and labels[-2] in plain


def unreferenced(facts: dict) -> list[str]:
    """JD domains that no local file even mentions - the 'upstream added a mirror' signal."""
    notes: list[str] = []
    for plugin, files in PLUGIN_FILES.items():
        domains = (facts.get(plugin) or {}).get("domains") or []
        if not domains:
            continue
        blob = ""
        for rel in files:
            path = MPV_DIR / rel
            if path.is_file():
                blob += path.read_text(encoding="utf-8", errors="ignore").lower()
        missing = [domain for domain in domains if not _covered(plugin, domain, blob)]
        if missing:
            notes.append(f"{plugin}: upstream domain(s) not referenced locally: {', '.join(missing)}")
    return notes


def main() -> int:
    if not (MIRROR / jd_sync.PLUGINS).is_dir():
        print(f"jd_sync: mirror missing at {MIRROR} - nothing done")
        return 0

    pulled_ok, pulled_detail = jd_sync.pull_mirror(MIRROR)
    facts = jd_sync.extract_facts(MIRROR)
    drift_before = jd_sync.report(facts, MPV_DIR)
    changed = jd_sync.apply_facts(facts, MPV_DIR)
    drift_after = jd_sync.report(jd_sync.extract_facts(MIRROR), MPV_DIR)
    notes = unreferenced(facts)

    commit = ""
    if changed:
        git("add", "--", *changed)
        status = git("status", "--porcelain")
        if status.stdout.strip():
            head = git("log", "-1", "--format=%h %s", "--", jd_sync.PLUGINS)
            mirror_head = subprocess.run(
                ["git", "rev-parse", "--short", "HEAD"], cwd=MIRROR, capture_output=True, text=True
            ).stdout.strip()
            message = (
                f"sync: JDownloader mirror {mirror_head}\n\n"
                f"Regenerated from {jd_sync.PLUGINS} (jd_sync.py --apply):\n"
                + "\n".join(f"- {name}" for name in changed)
            )
            done = git("-c", "user.name=jd-sync", "-c", "user.email=jd-sync@local", "commit", "-q", "-m", message)
            commit = done.stdout.strip() or ("committed" if done.returncode == 0 else f"commit failed: {done.stderr.strip()}")

    if not changed and not drift_before and not drift_after and pulled_ok and not notes:
        return 0  # quiet tick: nothing to say

    lines: list[str] = []
    if not pulled_ok:
        lines.append(f"⚠ mirror pull failed: {pulled_detail}")
    if changed:
        lines.append(f"✅ synced from JDownloader mirror: {', '.join(changed)} ({commit})")
    if drift_before and not changed:
        lines.append("drift detected but nothing applied:")
        lines += [f"  • {item}" for item in drift_before]
    if drift_after:
        lines.append("still drifted after apply:")
        lines += [f"  • {item}" for item in drift_after]
    if notes:
        lines.append("notes (port by hand if relevant):")
        lines += [f"  • {note}" for note in notes]
    if pulled_ok and not changed and (notes or drift_after):
        lines.insert(0, f"mirror at {pulled_detail}")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
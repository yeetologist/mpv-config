"""
stream_info_helper.py
Helper utility for mpv stream-info.lua:
1. Downloads and converts video thumbnails into raw 32-bit BGRA bytes for mpv's overlay-add.
2. Opens URLs in the default web browser.
"""

import os
import sys
import hashlib
import tempfile
import urllib.request
import subprocess
import webbrowser

def get_hash(text: str) -> str:
    return hashlib.md5(text.encode("utf-8", errors="ignore")).hexdigest()[:12]

def fetch_thumbnail(url_or_path: str, output_path: str, width: int = 240, height: int = 135) -> bool:
    if not url_or_path or not output_path:
        return False

    expected_size = width * height * 4
    if os.path.exists(output_path):
        try:
            if os.path.getsize(output_path) == expected_size:
                return True
        except OSError:
            pass

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    temp_dir = tempfile.gettempdir()

    try:
        if url_or_path.startswith("http://") or url_or_path.startswith("https://"):
            ext = ".webp" if "webp" in url_or_path.lower() else ".jpg"
            temp_file = os.path.join(temp_dir, f"thumb_dl_{get_hash(url_or_path)}{ext}")
            
            req = urllib.request.Request(
                url_or_path,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
            )
            with urllib.request.urlopen(req, timeout=8) as response:
                with open(temp_file, "wb") as f:
                    f.write(response.read())

            input_src = temp_file
            is_temp = True
        else:
            if not os.path.exists(url_or_path):
                return False
            input_src = url_or_path
            is_temp = False

        scale_filter = f"scale={width}:{height}"
        cmd = [
            "ffmpeg",
            "-y",
            "-v", "error",
            "-i", input_src,
            "-vf", scale_filter,
            "-vframes", "1",
            "-f", "rawvideo",
            "-pix_fmt", "bgra",
            output_path
        ]
        
        if not is_temp and not input_src.lower().endswith((".jpg", ".png", ".webp", ".jpeg")):
            cmd.insert(4, "-ss")
            cmd.insert(5, "00:00:01")

        res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        
        if is_temp and os.path.exists(temp_file):
            try:
                os.remove(temp_file)
            except OSError:
                pass

        if res.returncode == 0 and os.path.exists(output_path) and os.path.getsize(output_path) == expected_size:
            return True
        return False

    except Exception as e:
        sys.stderr.write(f"Error fetching thumbnail: {e}\n")
        return False

def open_url(url: str):
    if not url:
        return
    url = url.strip()
    if url.startswith("http://") or url.startswith("https://"):
        webbrowser.open(url)
    else:
        if len(url) == 11 and not "/" in url and not "\\" in url:
            webbrowser.open(f"https://www.youtube.com/watch?v={url}")
        elif os.path.exists(url):
            os.startfile(url)

def main():
    if len(sys.argv) < 2:
        print("Usage: stream_info_helper.py [fetch|open-url] ...")
        sys.exit(1)

    action = sys.argv[1].lower()

    if action == "fetch":
        if len(sys.argv) < 4:
            print("Usage: stream_info_helper.py fetch <url_or_path> <output_bgra> [w] [h]")
            sys.exit(1)
        url = sys.argv[2]
        output = sys.argv[3]
        w = int(sys.argv[4]) if len(sys.argv) > 4 else 240
        h = int(sys.argv[5]) if len(sys.argv) > 5 else 135
        success = fetch_thumbnail(url, output, w, h)
        sys.exit(0 if success else 1)

    elif action in ("open", "open-url"):
        if len(sys.argv) < 3:
            print("Usage: stream_info_helper.py open-url <url>")
            sys.exit(1)
        open_url(sys.argv[2])
        sys.exit(0)

    else:
        print(f"Unknown action: {action}")
        sys.exit(1)

if __name__ == "__main__":
    main()

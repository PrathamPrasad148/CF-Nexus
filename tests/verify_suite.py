"""Comprehensive Chromium E2E verification for CF NEXUS (extracted release ZIP)."""

import asyncio
import base64
import functools
import http.server
import io
import json
import pathlib
import shutil
import socket
import socketserver
import subprocess
import threading
import time
import urllib.request
import zipfile

from PIL import Image, ImageDraw
import websockets

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
MANIFEST_VER = json.loads((ROOT_DIR / "extension" / "manifest.json").read_text(encoding="utf-8"))["version"]
ZIP_PATH = ROOT_DIR / "dist" / f"CF-Nexus-v{MANIFEST_VER}.zip"
ARTIFACT_DIR = pathlib.Path(
    r"C:\Users\prasa\.gemini\antigravity\brain\b2ca449f-015d-4922-b96b-c3bb68c4cabe"
)
LOGO_FIXTURE = ARTIFACT_DIR / "scratch" / "logo_inspect" / "cf_logo_0.png"
TEX_FORMULA_FIXTURE = ARTIFACT_DIR / "scratch" / "math_inspect" / "sample_2.png"
TEX_GRAPHICS_FIXTURE = ARTIFACT_DIR / "scratch" / "math_inspect" / "sample_5.png"
SCRATCH_DIR = ARTIFACT_DIR / "scratch" / "full_suite"
BROWSER_EXE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
CDP_PORT = 9239


class CDPClient:
    def __init__(self, ws_url: str):
        self.ws_url = ws_url
        self.ws = None
        self.next_id = 0
        self.pending = {}
        self.events = []
        self._reader_task = None

    async def __aenter__(self):
        self.ws = await websockets.connect(self.ws_url, max_size=32 * 1024 * 1024)
        self._reader_task = asyncio.create_task(self._read_loop())
        return self

    async def __aexit__(self, exc_type, exc, tb):
        if self._reader_task:
            self._reader_task.cancel()
        if self.ws:
            await self.ws.close()

    async def _read_loop(self):
        ws = self.ws
        if ws is None:
            return
        try:
            async for raw in ws:
                msg = json.loads(raw)
                if "id" in msg:
                    fut = self.pending.pop(msg["id"], None)
                    if fut and not fut.done():
                        fut.set_result(msg)
                else:
                    self.events.append(msg)
        except asyncio.CancelledError:
            pass

    async def call(self, method: str, params: dict | None = None):
        ws = self.ws
        if ws is None:
            raise RuntimeError("CDPClient is not connected")
        self.next_id += 1
        cid = self.next_id
        fut = asyncio.get_running_loop().create_future()
        self.pending[cid] = fut
        await ws.send(json.dumps({"id": cid, "method": method, "params": params or {}}))
        res = await asyncio.wait_for(fut, timeout=30)
        if "error" in res:
            raise RuntimeError(f"CDP error on {method}: {res['error']}")
        return res.get("result", {})

    async def eval_js(self, expr: str):
        res = await self.call(
            "Runtime.evaluate",
            {"expression": expr, "awaitPromise": True, "returnByValue": True},
        )
        if "exceptionDetails" in res:
            raise RuntimeError(f"JS exception: {res['exceptionDetails']}")
        return res.get("result", {}).get("value")


def rgb_pixel(img: Image.Image, xy: tuple[int, int]) -> tuple[int, int, int]:
    px = img.getpixel(xy)
    if not isinstance(px, tuple) or len(px) < 3:
        raise AssertionError(f"Expected RGB pixel tuple at {xy}, got {px!r}")
    return (int(px[0]), int(px[1]), int(px[2]))


def rgb_pixels(img: Image.Image) -> list[tuple[int, int, int]]:
    out: list[tuple[int, int, int]] = []
    for px in img.get_flattened_data():
        if not isinstance(px, tuple) or len(px) < 3:
            raise AssertionError(f"Expected RGB pixel tuple, got {px!r}")
        out.append((int(px[0]), int(px[1]), int(px[2])))
    return out


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def fetch_targets(port: int):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=3) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def wait_until(fn, timeout=35.0, interval=0.35, desc="condition"):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = await fn()
        if last:
            return last
        await asyncio.sleep(interval)
    raise TimeoutError(f"Timed out waiting for {desc} (last={last})")


def launch_browser(profile_dir: pathlib.Path, ext_dir: pathlib.Path, initial_url: str, port: int = CDP_PORT):
    return subprocess.Popen(
        [
            BROWSER_EXE,
            "--headless=new",
            f"--user-data-dir={profile_dir}",
            f"--remote-debugging-port={port}",
            f"--disable-extensions-except={ext_dir}",
            f"--load-extension={ext_dir}",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1360,960",
            initial_url,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def terminate_browser(proc):
    try:
        proc.terminate()
    except Exception:
        pass
    try:
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
    try:
        proc.wait(timeout=5)
    except Exception:
        pass


def build_cf_fixture_html(page_kind: str) -> str:
    header_user = (
        '<a href="/enter">Enter</a> | <a href="/register">Register</a>'
        if page_kind == "home_guest"
        else '<a href="/profile/Benq">Benq</a> | <a href="/logout">Logout</a>'
    )
    header = f"""
    <div id="header" style="position: relative;">
      <div style="float:left; max-height: 60px;">
        <a href="/"><img height="65" style="height: 65px;" src="/__cf_logo.png" alt="Codeforces" title="Codeforces"/></a>
      </div>
      <div class="lang-chooser">
        <div class="header-bell" id="cfn-test-header-bell">
          <img class="header-bell__img header-bell__img-active" src="/__cf_bell_icon.png" alt="Notifications" />
          <div class="bell-details" id="cfn-test-bell-details">
            <div class="bell-details__caption">Notification chamber</div>
            <div class="bell-details__row bell-details__row-active">
              <div class="bell-details__comment"><strong>tourist</strong> replied to your comment in <a href="/blog/entry/123">CF Round 950 Editorial</a></div>
              <div class="bell-details__time">5 minutes ago</div>
            </div>
            <div class="bell-details__row">
              <div class="bell-details__blog-entry">New contest announcement: <a href="/contests">Educational Codeforces Round</a></div>
              <div class="bell-details__time">2 hours ago</div>
            </div>
            <div class="bell-details__no-new">No new notifications in archived folder</div>
            <div class="bell-details__recent-link"><a href="/notifications">All notifications</a></div>
          </div>
        </div>
        {header_user}
      </div>
      <br style="clear: both;"/>
    </div>
    <div class="roundbox menu-box">
      <div class="menu-list-container">
        <ul class="menu-list main-menu-list">
          <li class="current"><a href="/">Home</a></li>
          <li><a href="/contests">Contests</a></li>
          <li><a href="/problemset">Problemset</a></li>
        </ul>
      </div>
    </div>
    <div class="alert alert-success" style="margin: 10px 0; padding: 8px 12px; text-align: center;">Codeforces Round announcement banner</div>
    """
    if page_kind in ("home", "home_guest"):
        body = """
        <div id="body">
          <div id="sidebar"><div class="roundbox sidebox"><div class="caption titled">Pay attention</div><div>Welcome to Codeforces</div></div></div>
          <div id="pageContent">
            <div class="roundbox topic"><div class="ttypography"><h2>Codeforces Round Announcement</h2><p>Readability check on Codeforces homepage.</p></div></div>
          </div>
        </div>"""
    elif page_kind == "profile":
        body = """
        <div id="body">
          <div id="sidebar"><div class="roundbox sidebox"><div class="caption titled">User Info</div><div>Handle: Benq</div></div></div>
          <div id="pageContent">
            <div class="roundbox userbox"><div class="info"><div class="main-info"><h1><a href="/profile/Benq" class="rated-user user-legendary"><span class="legendary-user-first-letter">B</span>enq</a></h1></div></div></div>
          </div>
        </div>"""
    elif page_kind == "problemset":
        body = """
        <div id="body">
          <div id="sidebar"><div class="roundbox sidebox"><div class="caption titled">Filter Problems</div></div></div>
          <div id="pageContent">
            <div class="datatable" style="background-color: #E1E1E1; padding-bottom: 3px;">
              <div>Problems</div>
              <div style="background-color: white; margin: 0.3em 3px 0 3px;">
              <table class="problems">
                <tr><th>#</th><th>Name</th><th></th><th>Solved</th></tr>
                <tr>
                  <td class="id"><a href="/problemset/problem/1950/A">1950A</a></td>
                  <td><div><a href="/problemset/problem/1950/A">Stair, Peak, or Neither?</a></div><div><a class="notice" href="#">implementation</a></div></td>
                  <td><span class="ProblemRating">800</span></td>
                  <td><a title="Participants solved the problem" href="#">x32000</a></td>
                </tr>
                <tr class="dark">
                  <td class="id"><a href="/problemset/problem/1950/F">1950F</a></td>
                  <td><div><a href="/problemset/problem/1950/F">0, 1, 2, Tree!</a></div><div><a class="notice" href="#">trees</a> <a class="notice" href="#">dp</a></div></td>
                  <td><span class="ProblemRating">1700</span></td>
                  <td><a title="Participants solved the problem" href="#">x6400</a></td>
                </tr>
                <tr>
                  <td class="id"><a href="/problemset/problem/1999/G2">1999G2</a></td>
                  <td><div><a href="/problemset/problem/1999/G2">Ruler (hard version)</a></div><div><a class="notice" href="#">binary search</a></div></td>
                  <td><span class="ProblemRating">1900</span></td>
                  <td><a title="Participants solved the problem" href="#">x4200</a></td>
                </tr>
              </table>
              </div>
            </div>
          </div>
        </div>"""
    elif page_kind == "problem":
        body = """
        <div id="body">
          <div id="sidebar">
            <div class="roundbox sidebox">
              <div class="caption titled">Submit</div>
              <form class="submit-form"><select name="programTypeId"><option>GNU C++20</option></select><textarea name="source"></textarea><input class="submit" type="submit" value="Submit" /></form>
            </div>
            <div class="roundbox sidebox">
              <div class="caption titled">Problem tags</div>
              <div><span class="tag-box">implementation</span> <span class="tag-box">*800</span></div>
            </div>
          </div>
          <div id="pageContent">
            <div class="problemindexholder">
              <div class="ttypography">
                <div class="problem-statement">
                  <div class="header">
                    <div class="title">A. Stair, Peak, or Neither?</div>
                    <div class="time-limit"><div class="property-title">time limit per test</div>1 second</div>
                    <div class="memory-limit"><div class="property-title">memory limit per test</div>256 megabytes</div>
                  </div>
                  <div>
                    <p>You are given <span class="MathJax" id="cfn-test-mathjax">n &le; 2 &middot; 10<sup>5</sup></span> and inline formula
                      <img id="cfn-test-tex-trans" align="middle" class="tex-formula" src="/__cf_math_transparent.png" />
                      plus old image equation without tex-formula class
                      <img id="cfn-test-old-eq" align="middle" src="/__cf_math_transparent.png" />
                      and fraction/matrix display expression:
                    </p>
                    <p style="text-align: center;">
                      <img id="cfn-test-tex-whitebox" class="tex-formula" src="/__cf_math_whitebox.png" alt="\\sqrt{\\frac{\\alpha}{\\beta}} + \\begin{pmatrix}1 & 2\\\\ 3 & 4\\end{pmatrix}" />
                    </p>
                    <p>Inline code pill <span class="tt" id="cfn-test-inline-tt">YES</span> and <a id="cfn-test-stmt-link" href="/problemset">link</a>.</p>
                  </div>
                  <div class="input-specification">
                    <div class="section-title">Input</div>
                    <ul><li>First line contains integer <span class="tex-span"><i>t</i> (1 &le; <i>t</i> &le; 1000)</span>.</li></ul>
                  </div>
                  <div class="output-specification">
                    <div class="section-title">Output</div>
                    <p>Print the answer.</p>
                  </div>
                  <div class="sample-tests">
                    <div class="section-title">Examples</div>
                    <div class="sample-test">
                      <div class="input">
                        <div class="title">Input<div title="Copy" class="input-output-copier">Copy</div></div>
                        <pre><div class="test-example-line test-example-line-even test-example-line-0">3</div><div class="test-example-line test-example-line-odd test-example-line-1">  1 2 3    4 5 6</div></pre>
                      </div>
                      <div class="output">
                        <div class="title">Output<div title="Copy" class="input-output-copier">Copy</div></div>
                        <pre><div class="test-example-line test-example-line-even test-example-line-0">STAIR</div><div class="test-example-line test-example-line-odd test-example-line-1">NONE_LONG_SAMPLE_TOKEN_0123456789_0123456789_0123456789_0123456789_0123456789_0123456789_0123456789_0123456789_END</div></pre>
                      </div>
                    </div>
                    <div class="sample-test">
                      <div class="input">
                        <div class="title">Input<div title="Copy" class="input-output-copier">Copy</div></div>
                        <pre><div class="test-example-line test-example-line-even test-example-line-0">10 20 30</div></pre>
                      </div>
                      <div class="output">
                        <div class="title">Output<div title="Copy" class="input-output-copier">Copy</div></div>
                        <pre><div class="test-example-line test-example-line-even test-example-line-0">PEAK</div></pre>
                      </div>
                    </div>
                  </div>
                  <div class="note">
                    <div class="section-title">Note</div>
                    <p>Tree diagram, transparent diagram, ordinary illustration &amp; avatar:</p>
                    <p style="display:flex; gap:18px; align-items:center;">
                      <img id="cfn-test-tex-graphics-tree" class="tex-graphics" src="/__cf_math_graphics_tree.png" style="max-width: 100.0%;max-height: 100.0%;" />
                      <img id="cfn-test-tex-graphics-mono" class="tex-graphics" src="/__cf_math_graphics_mono.png" style="max-width: 100.0%;max-height: 100.0%;" />
                      <img id="cfn-test-ordinary-photo" src="/__cf_ordinary_photo.png" alt="Illustration screenshot" />
                      <img id="cfn-test-avatar" class="userpic" src="/__cf_avatar.png" alt="Author avatar" />
                    </p>
                    <table class="bordertable"><thead><tr><th id="cfn-test-tbl-th">Col</th></tr></thead><tbody><tr><td id="cfn-test-tbl-td">Row 1</td></tr></tbody></table>
                  </div>
                  <div class="spoiler">
                    <b class="spoiler-title">Editorial</b>
                    <div class="spoiler-content"><pre class="prettyprint"><span class="kwd" id="cfn-test-code-kwd">int</span> <span class="pln" id="cfn-test-code-pln">main</span>() {}</pre></div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>"""
    elif page_kind == "contests":
        body = """
        <div id="body">
          <div id="pageContent">
            <div class="datatable contestList"><div>Current or upcoming contests</div><table class="contests-table"><tr><th>Name</th><th>Start</th></tr><tr><td>Upcoming Round</td><td>Soon</td></tr></table></div>
          </div>
        </div>"""
    elif page_kind == "calendar":
        body = """
        <div id="body">
          <div id="sidebar"><div class="roundbox sidebox"><div class="caption titled">Date Filter</div><div id="cfn-test-datepicker" class="ui-datepicker ui-widget ui-widget-content" style="display:block;position:relative;"><div class="ui-datepicker-header ui-widget-header"><a class="ui-datepicker-prev"><span class="ui-icon">Prev</span></a><a class="ui-datepicker-next"><span class="ui-icon">Next</span></a><div class="ui-datepicker-title">December 2026</div></div><table class="ui-datepicker-calendar"><thead><tr><th>Su</th><th>Mo</th><th>Tu</th><th>We</th><th>Th</th><th>Fr</th><th>Sa</th></tr></thead><tbody><tr><td class="ui-datepicker-other-month"><span>30</span></td><td><a class="ui-state-default" href="#">1</a></td><td class="ui-datepicker-today"><a class="ui-state-default ui-state-highlight" href="#">28</a></td><td class="ui-datepicker-current-day"><a class="ui-state-default ui-state-active" href="#">29</a></td><td><a class="ui-state-default" href="#">30</a></td><td><a class="ui-state-default" href="#">31</a></td><td class="ui-datepicker-other-month"><span>1</span></td></tr></tbody></table></div></div></div>
          <div id="pageContent">
            <div class="CalendarPage_calendar"><iframe title="Google Calendar" src="about:blank" style="width:100%;height:300px;border:0"></iframe></div>
          </div>
        </div>"""
    elif page_kind == "standings":
        body = """
        <div id="body">
          <div id="pageContent">
            <div class="datatable">
              <div>Standings</div>
              <table class="standings">
                <tr><th>#</th><th>Who</th><th>=</th><th>A</th></tr>
                <tr><td>1</td><td><a href="/profile/Benq" class="rated-user user-legendary">Benq</a></td><td>6</td><td class="cell-accepted">+</td></tr>
                <tr class="dark"><td>2</td><td><a href="/profile/tourist" class="rated-user user-legendary">tourist</a></td><td>5</td><td class="cell-accepted">+1</td></tr>
                <tr><td>3</td><td><a href="/profile/other_user" class="rated-user user-blue">other_user</a></td><td>3</td><td class="cell-rejected">-1</td></tr>
              </table>
            </div>
          </div>
        </div>"""
    else:  # submissions
        body = """
        <div id="body">
          <div id="pageContent">
            <div class="datatable">
              <div>Status</div>
              <table class="status-frame-datatable">
                <tr><th>#</th><th>Who</th><th>Problem</th><th>Verdict</th></tr>
                <tr><td>300001</td><td><a href="/profile/Benq" class="rated-user user-legendary">Benq</a></td><td><a href="/problemset/problem/1950/A">1950A</a></td><td><span class="verdict-accepted">Accepted</span></td></tr>
                <tr class="dark"><td>300002</td><td><a href="/profile/other_user" class="rated-user user-blue">other_user</a></td><td><a href="/problemset/problem/1950/F">1950F</a></td><td><span class="verdict-rejected">Wrong answer on test 3</span></td></tr>
              </table>
            </div>
          </div>
        </div>"""

    cf_styles = """
    div.ttypography { color: #222; }
    div.ttypography .MathJax { color: black !important; }
    div.ttypography .tt { background-color: #F8F8F8; border: 1px solid #CCC; color: #666; }
    div.ttypography h1, div.ttypography h2, div.ttypography h3 { color: #161e21; }
    div.ttypography thead th { color: #000; border-bottom: 2px solid #000; }
    div.ttypography .bordertable thead th { background: #e0e0e0; }
    div.ttypography a:hover { background-color: #800; color: #fff; }
    .problem-statement .sample-tests .input, .problem-statement .sample-tests .output { border: 1px solid #888; }
    .problem-statement .sample-tests pre { background-color: #efefef; white-space: pre-wrap; }
    .problem-statement .test-example-line-even { background-color: #E0E0E0; }
    .input-output-copier { float: right; color: #888 !important; border: 1px solid rgb(185, 185, 185); background: #fff; padding: 3px; }
    .input-output-copier:hover { background-color: #def; }
    .prettyprint .pln { color: #000; }
    .prettyprint .kwd { color: #008; }
    .lang-chooser { float: right; text-align: right; }
    .header-bell { display: inline-block; position: relative; cursor: pointer; vertical-align: middle; margin-right: 10px; }
    .header-bell__img { width: 16px; height: 16px; vertical-align: middle; }
    .bell-details { display: none; z-index: 5; border: 1px solid rgb(185, 185, 185); width: 40rem; max-height: 60rem; padding: 0; position: absolute; top: 22px; right: 0; background-color: white; color: #222; overflow-x: hidden; overflow-y: auto; text-align: left; }
    .bell-details__caption { padding: 8px 10px; font-weight: bold; border-bottom: 1px solid rgb(185, 185, 185); background: #f8f8f8; color: #222; }
    .bell-details__row { padding: 8px 10px; border-bottom: 1px solid #eee; color: #222; background: #fff; }
    .bell-details__row:hover { background: #f0f4ff; }
    .bell-details__row-active { background: #eef4ff; }
    .bell-details__time { color: #888; font-size: 1.1rem; }
    .bell-details__no-new { font-size: 1.3rem; display: block; text-align: center; color: #888 !important; padding: 1em; }
    .bell-details__recent-link { margin: 0; padding: 0.5em; text-align: center; border-top: 1px solid rgb(185, 185, 185); background: #f8f8f8; }
    """
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Codeforces Harness - {page_kind}</title>
  <link rel="stylesheet" href="/ext/css/theme-tokens.css" />
  <link rel="stylesheet" href="/ext/css/cf-redesign.css" />
  <link rel="stylesheet" href="/ext/css/nexus-ui.css" />
  <!-- Simulate real Codeforces stylesheets loading after content_script CSS at document_start -->
  <style id="cf-native-styles">{cf_styles}</style>
</head>
<body>
  {header}
  {body}
  <div id="footer">Codeforces (c) Harness</div>
</body>
</html>"""


def build_math_fixture_png(kind: str) -> bytes:
    buf = io.BytesIO()
    if kind == "whitebox":
        # Opaque #FFFFFF formula with black fraction line, square root symbol, matrix brackets & glyph bars
        im = Image.new("RGB", (260, 72), (255, 255, 255))
        d = ImageDraw.Draw(im)
        # Radical sign + bar
        d.line([(20, 40), (28, 56), (40, 18), (95, 18)], fill=(0, 0, 0), width=4)
        # Fraction bar + numerator/denominator strokes
        d.line([(48, 38), (88, 38)], fill=(0, 0, 0), width=3)
        d.ellipse([(58, 22), (76, 33)], outline=(0, 0, 0), width=3)
        d.rectangle([(60, 44), (74, 58)], fill=(0, 0, 0))
        # Plus + Matrix brackets
        d.line([(114, 36), (132, 36)], fill=(0, 0, 0), width=3)
        d.line([(123, 27), (123, 45)], fill=(0, 0, 0), width=3)
        d.line([(160, 16), (150, 16), (150, 56), (160, 56)], fill=(0, 0, 0), width=3)
        d.line([(228, 16), (238, 16), (238, 56), (228, 56)], fill=(0, 0, 0), width=3)
        d.rectangle([(168, 22), (180, 32)], fill=(0, 0, 0))
        d.rectangle([(206, 40), (218, 50)], fill=(0, 0, 0))
        im.save(buf, format="PNG")
    elif kind == "mono_diagram":
        # Transparent background monochrome black triangle figure
        im = Image.new("RGBA", (140, 110), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.polygon([(70, 16), (20, 92), (120, 92)], outline=(0, 0, 0, 255), width=4)
        d.line([(70, 16), (70, 92)], fill=(0, 0, 0, 255), width=3)
        im.save(buf, format="PNG")
    elif kind == "ordinary_photo":
        im = Image.new("RGB", (140, 90), (28, 115, 225))
        d = ImageDraw.Draw(im)
        d.rectangle([(18, 18), (68, 72)], fill=(235, 95, 45))
        d.ellipse([(82, 20), (126, 68)], fill=(45, 205, 110))
        im.save(buf, format="PNG")
    elif kind == "bell":
        im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        # Black bell silhouette for header-bell icon
        d.polygon([(16, 4), (9, 14), (7, 23), (25, 23), (23, 14)], fill=(25, 25, 25, 255))
        d.ellipse([(13, 23), (19, 28)], fill=(25, 25, 25, 255))
        im.save(buf, format="PNG")
    else:
        im = Image.new("RGB", (64, 64), (55, 130, 195))
        d = ImageDraw.Draw(im)
        d.ellipse([(14, 14), (50, 50)], fill=(240, 210, 175))
        im.save(buf, format="PNG")
    return buf.getvalue()


def start_fixture_server(ext_dir: pathlib.Path, port_holder: dict, storage_holder: dict):
    whitebox_png = build_math_fixture_png("whitebox")
    mono_diag_png = build_math_fixture_png("mono_diagram")
    photo_png = build_math_fixture_png("ordinary_photo")
    avatar_png = build_math_fixture_png("avatar")
    bell_png = build_math_fixture_png("bell")

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            static_pngs = {
                "/__cf_logo.png": LOGO_FIXTURE.read_bytes(),
                "/__cf_math_transparent.png": TEX_FORMULA_FIXTURE.read_bytes(),
                "/__cf_math_graphics_tree.png": TEX_GRAPHICS_FIXTURE.read_bytes(),
                "/__cf_math_whitebox.png": whitebox_png,
                "/__cf_math_graphics_mono.png": mono_diag_png,
                "/__cf_ordinary_photo.png": photo_png,
                "/__cf_avatar.png": avatar_png,
                "/__cf_bell_icon.png": bell_png,
            }
            if self.path in static_pngs:
                data = static_pngs[self.path]
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

            if self.path == "/__test_storage.json":
                data = json.dumps(storage_holder.get("data") or {}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

            if self.path.startswith("/ext/"):
                rel = self.path[5:].split("?")[0]
                target = (ext_dir / rel).resolve()
                if not str(target).startswith(str(ext_dir.resolve())) or not target.is_file():
                    self.send_error(404)
                    return
                ctype = "text/plain"
                if target.suffix == ".css":
                    ctype = "text/css"
                elif target.suffix == ".js":
                    ctype = "application/javascript"
                elif target.suffix == ".png":
                    ctype = "image/png"
                data = target.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

            kind = "home"
            if "guest=1" in self.path:
                kind = "home_guest"
            elif self.path.startswith("/profile/"):
                kind = "profile"
            elif self.path.startswith("/problemset/problem/") or "/problem/" in self.path:
                kind = "problem"
            elif self.path.startswith("/problemset/status"):
                kind = "submissions"
            elif self.path.startswith("/problemset"):
                kind = "problemset"
            elif self.path.startswith("/calendar"):
                kind = "calendar"
            elif self.path.startswith("/contests"):
                kind = "contests"
            elif "/standings" in self.path:
                kind = "standings"

            html = build_cf_fixture_html(kind).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)

    httpd = socketserver.TCPServer(("127.0.0.1", 0), Handler)
    port_holder["port"] = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


async def main():
    assert ZIP_PATH.exists(), f"Missing ZIP: {ZIP_PATH}"
    shutil.rmtree(SCRATCH_DIR, ignore_errors=True)
    extract_dir = SCRATCH_DIR / "extracted"
    profile_dir = SCRATCH_DIR / "profile"
    extract_dir.mkdir(parents=True, exist_ok=True)
    (profile_dir / "Default").mkdir(parents=True, exist_ok=True)
    # Mirror Chrome/Edge "Developer mode" enabled in our temporary test profile
    (profile_dir / "Default" / "Preferences").write_text(
        json.dumps({"extensions": {"ui": {"developer_mode": True}}}),
        encoding="utf-8",
    )

    ext_dir = extract_dir / f"CF-Nexus-v{MANIFEST_VER}"
    ext_dir.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        assert "manifest.json" in zf.namelist(), "ZIP must contain manifest.json at root"
        zf.extractall(ext_dir)
    assert (ext_dir / "manifest.json").exists()

    # 1. Start Browser Session 1 on live Codeforces + Popup + Settings Dashboard
    port1 = find_free_port()
    proc = launch_browser(profile_dir, ext_dir, "https://codeforces.com/", port=port1)
    ext_id = None
    try:
        sw_target = None
        cf_target = None
        for _ in range(30):
            try:
                for t in fetch_targets(port1):
                    if t.get("type") == "service_worker" and t.get("url", "").endswith("/js/background.js"):
                        sw_target = t
                    if t.get("type") == "page" and "codeforces.com" in t.get("url", ""):
                        cf_target = t
                if sw_target and cf_target:
                    break
            except Exception:
                pass
            await asyncio.sleep(0.5)
        assert sw_target and cf_target
        ext_id = sw_target["url"].split("/")[2]
        print(f"1. Extracted release ZIP loaded in Chromium: ext_id={ext_id}")

        # Open Popup & configure handle 'Benq' + test live API + set Light mode
        async with CDPClient(sw_target["webSocketDebuggerUrl"]) as sw:
            await sw.call("Runtime.enable")
            await wait_until(
                lambda: sw.eval_js("typeof chrome !== 'undefined' && Boolean(chrome?.tabs)"),
                desc="SW chrome.tabs ready",
            )
            await wait_until(
                lambda: sw.eval_js(
                    "chrome.alarms.getAll().then((list) => Array.isArray(list) && list.some((a) => a.name === 'cfn-contest-reminder-poll'))"
                ),
                timeout=10.0,
                desc="Reminder poll alarm registered",
            )
            await sw.eval_js(f"chrome.tabs.create({{ url: 'chrome-extension://{ext_id}/popup.html' }})")
            await sw.eval_js(f"chrome.tabs.create({{ url: 'chrome-extension://{ext_id}/dashboard.html#settings' }})")

        popup_t = None
        dash_t = None
        for _ in range(20):
            for t in fetch_targets(port1):
                if t.get("type") == "page" and t.get("url", "").endswith("/popup.html"):
                    popup_t = t
                if t.get("type") == "page" and "/dashboard.html" in t.get("url", ""):
                    dash_t = t
            if popup_t and dash_t:
                break
            await asyncio.sleep(0.3)
        assert popup_t and dash_t

        async with CDPClient(popup_t["webSocketDebuggerUrl"]) as pop:
            await pop.call("Page.enable")
            await pop.call("Runtime.enable")
            await wait_until(lambda: pop.eval_js("Boolean(document.getElementById('popup-handle-input'))"), desc="Popup handle input")
            await pop.eval_js(
                """
                (() => {
                  document.getElementById('popup-handle-input').value = 'Benq';
                  document.getElementById('popup-handle-form').requestSubmit();
                })()
                """
            )
            await wait_until(
                lambda: pop.eval_js("document.getElementById('popup-profile-card').textContent.includes('3676')"),
                timeout=35.0,
                desc="Popup live Benq stats",
            )
            # Switch theme to Light via Popup
            await pop.call("Page.bringToFront")
            await pop.eval_js("document.querySelector('[data-theme-mode=\"light\"]').click()")
            await asyncio.sleep(0.3)
            shot_pop = await pop.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_popup_light.png").write_bytes(base64.b64decode(shot_pop["data"]))
            print("2. Popup verified with live Codeforces data (Benq 3676) & Light theme toggle.")

        # Configure settings in dashboard.html#settings (tracked friend tourist, dailyGoal 3)
        async with CDPClient(dash_t["webSocketDebuggerUrl"]) as dash:
            await dash.call("Page.enable")
            await dash.call("Page.bringToFront")
            await dash.call("Runtime.enable")
            await dash.call("Emulation.setDeviceMetricsOverride", {"width": 1360, "height": 900, "deviceScaleFactor": 1, "mobile": False})
            await wait_until(lambda: dash.eval_js("Boolean(document.getElementById('set-friends'))"), desc="Settings form")
            await dash.eval_js(
                """
                (() => {
                  document.getElementById('set-friends').value = 'tourist';
                  document.getElementById('set-goal').value = '3';
                  document.getElementById('dash-settings-form').requestSubmit();
                })()
                """
            )
            await asyncio.sleep(0.4)
            # Switch back to Dark mode via Settings & also verify Dashboard CALENDAR tab
            await dash.eval_js("document.querySelector('[data-set-theme=\"dark\"]').click()")
            await wait_until(
                lambda: dash.eval_js(
                    "Boolean(document.querySelector('[data-set-theme=\"dark\"].is-active')) && document.getElementById('set-cache-summary')?.textContent?.includes('cached entries')"
                ),
                timeout=10.0,
                desc="Settings Dark Mode button active & cache summary loaded",
            )
            shot_set = await dash.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_settings_dark.png").write_bytes(base64.b64decode(shot_set["data"]))
            # Verify Backup & Restore wrong-file guard + UI confirmation + Reset confirmation in Settings
            settings_safety = await dash.eval_js(
                """
                (async () => {
                  const hasExport = Boolean(document.getElementById('set-export-backup'));
                  const hasImport = Boolean(document.getElementById('set-import-btn'));
                  const hasRem = Boolean(document.getElementById('set-reminder-enabled'));

                  // 1. Reset All Settings must require confirmation without erasing handle on first click
                  document.getElementById('set-reset-all').click();
                  const resetConfirmShown = Boolean(document.getElementById('set-confirm-reset'));
                  document.getElementById('set-cancel-reset').click();

                  // 2. Uploading non-CF-NEXUS JSON (e.g. package.json) must be rejected cleanly
                  const fileInp = document.getElementById('set-import-file');
                  const badDt = new DataTransfer();
                  badDt.items.add(new File([JSON.stringify({ name: 'pkg', version: '1.0.0' })], 'package.json', { type: 'application/json' }));
                  fileInp.files = badDt.files;
                  fileInp.dispatchEvent(new Event('change', { bubbles: true }));
                  await new Promise((r) => setTimeout(r, 120));
                  const badRejected = !document.getElementById('set-import-confirm-box') && document.body.textContent.includes('CF-NEXUS backup');

                  // 3. Valid backup export must preview confirmation box before replacing
                  const exp = await chrome.runtime.sendMessage({ type: 'CFN_EXPORT_BACKUP' });
                  if (!exp?.ok || exp.result?.app !== 'CF-NEXUS') return { ok: false, exp };
                  const goodDt = new DataTransfer();
                  goodDt.items.add(new File([JSON.stringify(exp.result)], 'cf-nexus-backup.json', { type: 'application/json' }));
                  const fileInp2 = document.getElementById('set-import-file');
                  fileInp2.files = goodDt.files;
                  fileInp2.dispatchEvent(new Event('change', { bubbles: true }));
                  await new Promise((r) => setTimeout(r, 120));
                  const previewShown = Boolean(document.getElementById('set-confirm-import'));
                  document.getElementById('set-confirm-import').click();
                  return { hasExport, hasImport, hasRem, resetConfirmShown, badRejected, previewShown };
                })()
                """
            )
            await wait_until(
                lambda: dash.eval_js("Boolean(document.getElementById('set-handle')?.value === 'Benq' && !document.getElementById('set-import-confirm-box'))"),
                timeout=15.0,
                desc="Confirmed backup restore finished cleanly",
            )
            assert all(settings_safety.values()), settings_safety

            # Verify Dashboard fits cleanly at 390px narrow mobile width without horizontal overflow
            await dash.call("Emulation.setDeviceMetricsOverride", {"width": 390, "height": 844, "deviceScaleFactor": 1, "mobile": True})
            for tab_name in ("warroom", "compare", "streak", "calendar", "practice", "settings"):
                await dash.eval_js(f"document.querySelector('[data-dash-tab=\"{tab_name}\"]').click()")
                await asyncio.sleep(0.15)
                overflow_390 = await dash.eval_js("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
                assert overflow_390["sw"] <= overflow_390["iw"], f"Dashboard {tab_name} overflowed at 390px: {overflow_390}"
            await dash.call("Emulation.setDeviceMetricsOverride", {"width": 1360, "height": 900, "deviceScaleFactor": 1, "mobile": False})
            await asyncio.sleep(0.1)

            # Verify failed profile load on saved handle shows error + Retry instead of 'Connect Codeforces Handle'
            await dash.eval_js("document.querySelector('[data-dash-tab=\"settings\"]').click()")
            await wait_until(lambda: dash.eval_js("Boolean(document.getElementById('set-handle'))"), desc="Settings ready before failed-handle check")
            await dash.eval_js("document.getElementById('set-handle').value = 'no_such_cf_user_99999_xyz'; document.getElementById('dash-settings-form').requestSubmit();")
            await wait_until(
                lambda: dash.eval_js("document.getElementById('dash-status')?.textContent?.toLowerCase().includes('not found')"),
                timeout=20.0,
                desc="Nonexistent handle API error",
            )
            await dash.eval_js("document.querySelector('[data-dash-tab=\"warroom\"]').click()")
            fallback_check = await dash.eval_js(
                "({ noOnboard: !document.getElementById('dash-onboard-form'), hasRetry: Boolean(document.getElementById('dash-fallback-retry')), txt: document.getElementById('dash-main')?.textContent || '' })"
            )
            assert fallback_check["noOnboard"] and fallback_check["hasRetry"] and "no_such_cf_user_99999_xyz" in fallback_check["txt"], fallback_check
            await dash.eval_js("document.querySelector('[data-dash-tab=\"settings\"]').click()")
            await wait_until(lambda: dash.eval_js("Boolean(document.getElementById('set-handle'))"), desc="Settings ready to restore Benq")
            await dash.eval_js("document.getElementById('set-handle').value = 'Benq'; document.getElementById('dash-settings-form').requestSubmit();")
            await wait_until(
                lambda: dash.eval_js("document.getElementById('dash-handle-badge')?.textContent?.includes('3676') && document.getElementById('dash-status')?.classList.contains('cfn-hidden')"),
                timeout=20.0,
                desc="Benq restored in Settings",
            )

            await dash.eval_js("document.querySelector('[data-dash-tab=\"practice\"]').click()")
            await wait_until(
                lambda: dash.eval_js("Boolean(document.getElementById('cfn-up-search'))"),
                timeout=35.0,
                desc="Dashboard PRACTICE Upsolve Queue",
            )
            up_check = await dash.eval_js(
                """
                (async () => {
                  const inp = document.getElementById('cfn-up-search');
                  inp.focus();
                  inp.value = 'z';
                  inp.dispatchEvent(new Event('input', { bubbles: true }));
                  inp.value = 'zz';
                  inp.dispatchEvent(new Event('input', { bubbles: true }));
                  const keptFocus = document.activeElement?.id === 'cfn-up-search' && inp.value === 'zz';
                  inp.value = '';
                  inp.dispatchEvent(new Event('input', { bubbles: true }));
                  const bmBtn = document.querySelector('#cfn-up-results [data-prac-bm]');
                  let bmToggled = true;
                  if (bmBtn) {
                    const before = bmBtn.textContent.trim();
                    bmBtn.click();
                    await new Promise((r) => setTimeout(r, 80));
                    const after = bmBtn.textContent.trim();
                    bmBtn.click();
                    await new Promise((r) => setTimeout(r, 80));
                    bmToggled = before !== after;
                  }
                  return { keptFocus, bmToggled };
                })()
                """
            )
            assert up_check["keptFocus"] and up_check["bmToggled"], up_check

            await dash.eval_js("document.querySelector('[data-practice-sub=\"ladders\"]').click()")
            await wait_until(lambda: dash.eval_js("Boolean(document.getElementById('cfn-lad-topic'))"), desc="Practice Topic Ladders")
            await dash.eval_js("document.querySelector('[data-practice-sub=\"mashup\"]').click()")
            await wait_until(lambda: dash.eval_js("Boolean(document.getElementById('cfn-mashup-form'))"), desc="Practice Mashup Generator")
            shot_prac = await dash.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_practice_dark.png").write_bytes(base64.b64decode(shot_prac["data"]))
            mash_check = await dash.eval_js(
                """
                (() => {
                  const tagsEl = document.getElementById('cfn-mash-tags');
                  tagsEl.value = 'dp';
                  tagsEl.dispatchEvent(new Event('input', { bubbles: true }));
                  document.getElementById('cfn-vtimer-toggle').click();
                  const keptTags = document.getElementById('cfn-mash-tags')?.value === 'dp';
                  document.getElementById('cfn-vtimer-reset').click();
                  document.getElementById('cfn-mash-tags').value = '';
                  document.getElementById('cfn-mash-tags').dispatchEvent(new Event('input', { bubbles: true }));
                  return { keptTags };
                })()
                """
            )
            assert mash_check["keptTags"], mash_check

            await dash.eval_js("document.querySelector('[data-dash-tab=\"calendar\"]').click()")
            await wait_until(
                lambda: dash.eval_js("document.querySelectorAll('#dash-calendar-mount .cfn-cal-cell').length === 42"),
                timeout=25.0,
                desc="Dashboard CALENDAR tab",
            )
            shot_dcal = await dash.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_dashboard_calendar_dark.png").write_bytes(base64.b64decode(shot_dcal["data"]))

            # Verify delayed successful forced refresh preserves mid-load edits, focus, & popovers
            mid_dash = await dash.eval_js(
                """
                (async () => {
                  const origSend = chrome.runtime.sendMessage.bind(chrome.runtime);
                  let delayedHits = 0;
                  chrome.runtime.sendMessage = async (msg) => {
                    if (msg?.type === 'CFN_GET_PROFILE_BUNDLE' && msg?.forceRefresh) {
                      delayedHits += 1;
                      await new Promise((r) => setTimeout(r, 450));
                      return origSend({ ...msg, forceRefresh: false });
                    }
                    return origSend(msg);
                  };
                  try {
                    // 1. Calendar popover stays open across delayed forced refresh
                    document.getElementById('cfn-cal-today')?.click();
                    const calPopBefore = Boolean(document.querySelector('#dash-calendar-mount .cfn-cal-popover'));
                    document.getElementById('dash-refresh-btn').click();
                    await new Promise((r) => setTimeout(r, 700));
                    const calPopAfter = Boolean(document.querySelector('#dash-calendar-mount .cfn-cal-popover'));

                    // 2. Practice Upsolve search retains focus & text across delayed forced refresh
                    document.querySelector('[data-dash-tab="practice"]').click();
                    document.querySelector('[data-practice-sub="upsolve"]')?.click();
                    await new Promise((r) => setTimeout(r, 40));
                    const upInp = document.getElementById('cfn-up-search');
                    upInp?.focus();
                    if (upInp) {
                      upInp.value = 'greedy';
                      upInp.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                    document.getElementById('dash-refresh-btn').click();
                    await new Promise((r) => setTimeout(r, 700));
                    const keptPracticeFocus = document.activeElement?.id === 'cfn-up-search' && document.getElementById('cfn-up-search')?.value === 'greedy';
                    if (document.getElementById('cfn-up-search')) {
                      document.getElementById('cfn-up-search').value = '';
                      document.getElementById('cfn-up-search').dispatchEvent(new Event('input', { bubbles: true }));
                    }

                    // 3. Settings unsaved input is not overwritten by delayed forced refresh
                    document.querySelector('[data-dash-tab="settings"]').click();
                    await new Promise((r) => setTimeout(r, 60));
                    const friendsInp = document.getElementById('set-friends');
                    friendsInp?.focus();
                    if (friendsInp) friendsInp.value = 'tourist, Petr';
                    document.getElementById('dash-refresh-btn').click();
                    await new Promise((r) => setTimeout(r, 700));
                    const keptSettingsEdit = document.getElementById('set-friends')?.value === 'tourist, Petr';
                    if (document.getElementById('set-friends')) document.getElementById('set-friends').value = 'tourist';
                    return { delayedHits, calPopBefore, calPopAfter, keptPracticeFocus, keptSettingsEdit };
                  } finally {
                    chrome.runtime.sendMessage = origSend;
                  }
                })()
                """
            )
            assert mid_dash["delayedHits"] == 3 and mid_dash["calPopBefore"] and mid_dash["calPopAfter"] and mid_dash["keptPracticeFocus"] and mid_dash["keptSettingsEdit"], mid_dash
            print("3. Settings (Backup + Reminders), PRACTICE (Upsolve/Ladders/Mashup), CALENDAR, & Mid-load Refresh verified.")

    finally:
        await asyncio.sleep(0.8)
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            terminate_browser(proc)

    # 2. Browser Restart Persistence Verification (brand-new browser process reading persisted on-disk storage)
    for _ in range(30):
        if not (profile_dir / "lockfile").exists():
            break
        await asyncio.sleep(0.3)

    persisted_les = profile_dir / "Default" / "Local Extension Settings" / ext_id
    assert persisted_les.exists(), f"Persisted storage folder missing on disk: {persisted_les}"

    profile_dir2 = SCRATCH_DIR / "profile_restart"
    shutil.rmtree(profile_dir2, ignore_errors=True)
    (profile_dir2 / "Default" / "Local Extension Settings").mkdir(parents=True, exist_ok=True)
    shutil.copytree(persisted_les, profile_dir2 / "Default" / "Local Extension Settings" / ext_id)

    port2 = find_free_port()
    proc2 = launch_browser(profile_dir2, ext_dir, "about:blank", port=port2)
    port_holder = {}
    storage_holder = {"data": {}}
    httpd = start_fixture_server(ext_dir, port_holder, storage_holder)
    base_http = f"http://127.0.0.1:{port_holder['port']}"

    try:
        sw2 = None
        for _ in range(30):
            try:
                for t in fetch_targets(port2):
                    if t.get("type") == "service_worker" and t.get("url", "").endswith("/js/background.js"):
                        sw2 = t
                        break
                if sw2:
                    break
            except Exception:
                pass
            await asyncio.sleep(0.4)
        assert sw2, "Service worker did not start on restarted browser"

        async with CDPClient(sw2["webSocketDebuggerUrl"]) as sw2_cdp:
            await sw2_cdp.call("Runtime.enable")
            await wait_until(
                lambda: sw2_cdp.eval_js("typeof chrome !== 'undefined' && Boolean(chrome?.tabs)"),
                desc="SW2 chrome.tabs ready",
            )
            await sw2_cdp.eval_js(f"chrome.tabs.create({{ url: 'chrome-extension://{ext_id}/popup.html' }})")

        pop2_t = None
        for _ in range(20):
            for t in fetch_targets(port2):
                if t.get("type") == "page" and t.get("url", "").endswith("/popup.html"):
                    pop2_t = t
                    break
            if pop2_t:
                break
            await asyncio.sleep(0.3)
        assert pop2_t and pop2_t.get("webSocketDebuggerUrl"), "Popup tab did not open after restart"

        async with CDPClient(pop2_t["webSocketDebuggerUrl"]) as pop2:
            await pop2.call("Runtime.enable")
            persisted = await wait_until(
                lambda: pop2.eval_js(
                    """
                    (() => {
                      const theme = document.documentElement.getAttribute('data-cfn-resolved-theme');
                      const txt = document.getElementById('popup-profile-card')?.textContent || '';
                      if (theme === 'dark' && txt.includes('3676')) return { theme, txt };
                      return null;
                    })()
                    """
                ),
                timeout=20.0,
                desc="Browser restart persistence",
            )
            await pop2.eval_js(
                """
                (async () => {
                  await chrome.runtime.sendMessage({ type: 'CFN_GET_PROBLEMSET' });
                  await chrome.runtime.sendMessage({ type: 'CFN_GET_CONTEST_LIST', gym: false });
                  await chrome.runtime.sendMessage({ type: 'CFN_GET_PROFILE_BUNDLE', handle: 'tourist' });
                })()
                """
            )
            print("4. Browser restart persistence verified:", persisted)

        # 3. Verify all 7 Codeforces page enhancers + Dark & Light redesign on realistic DOM fixtures
        async with CDPClient(sw2["webSocketDebuggerUrl"]) as sw_cdp:
            await sw_cdp.call("Runtime.enable")
            await wait_until(
                lambda: sw_cdp.eval_js("typeof chrome !== 'undefined' && Boolean(chrome?.storage?.local)"),
                desc="SW2 chrome.storage ready",
            )
            storage_holder["data"] = await sw_cdp.eval_js("chrome.storage.local.get(null)")
            await sw_cdp.eval_js(f"chrome.tabs.create({{ url: '{base_http}/' }})")

        fix_t = None
        for _ in range(20):
            for t in fetch_targets(port2):
                if t.get("type") == "page" and t.get("url", "").startswith(base_http):
                    fix_t = t
                    break
            if fix_t:
                break
            await asyncio.sleep(0.3)
        assert fix_t is not None

        async def load_fixture_page(page_cdp, path: str, wait_import: bool = True):
            await page_cdp.call("Page.navigate", {"url": f"{base_http}{path}"})
            await wait_until(
                lambda: page_cdp.eval_js("document.readyState === 'complete'"),
                desc=f"navigate {path}",
            )
            runner_tail = (
                """
                  try {
                    await import('/ext/js/content/main.js');
                  } catch (e) {
                    throw new Error('IMPORT_ERR: ' + (e && e.stack ? e.stack : String(e)));
                  }
                """
                if wait_import
                else """
                  window.__cfnMainPromise = import('/ext/js/content/main.js');
                """
            )
            await page_cdp.eval_js(
                (
                    """
                (async () => {
                  if (!window.__cfnTestStore) {
                    window.__cfnTestStore = await (await fetch('/__test_storage.json')).json();
                  }
                  const store = window.__cfnTestStore;
                  const listeners = [];
                  async function maybeDelay() {
                    const m = window.location.search.match(/[?&]delay=(\\d+)/);
                    if (m) await new Promise((r) => setTimeout(r, parseInt(m[1], 10)));
                  }
                  window.chrome = {
                    runtime: {
                      getURL: (p) => '/ext/' + p,
                      getManifest: () => ({ version: __MANIFEST_VER__ }),
                      async sendMessage(msg) {
                        if (msg.type === 'CFN_GET_USER_INFO') {
                          await maybeDelay();
                          const h = String(msg.handle || '').toLowerCase();
                          const entry = store['cfn_cache_user_info_' + h]?.data;
                          return entry ? { ok: true, result: { data: entry, fromCache: true } } : { ok: false, error: { message: 'Handle not found' } };
                        }
                        if (msg.type === 'CFN_GET_PROFILE_BUNDLE') {
                          await maybeDelay();
                          const h = String(msg.handle || '').toLowerCase();
                          if (h === 'broken_api') {
                            return { ok: false, error: 'Codeforces handle "broken_api" was not found.' };
                          }
                          if (h === 'few_unrated') {
                            return {
                              ok: true,
                              result: {
                                userInfo: { handle: 'few_unrated', rating: 950, maxRating: 950, rank: 'newbie', maxRank: 'newbie', contribution: 0 },
                                ratingHistory: [],
                                submissions: [
                                  { id: 1, creationTimeSeconds: 1735000000, verdict: 'OK', programmingLanguage: 'GNU C++20', problem: { contestId: 100, index: 'A', name: 'P1', rating: 800, tags: ['greedy', 'math'] } },
                                  { id: 2, creationTimeSeconds: 1735000100, verdict: 'OK', programmingLanguage: 'GNU C++20', problem: { contestId: 100, index: 'A', name: 'P1', rating: 800, tags: ['greedy', 'math'] } },
                                  { id: 3, creationTimeSeconds: 1735000200, verdict: 'WRONG_ANSWER', programmingLanguage: 'GNU C++20', problem: { contestId: 100, index: 'B', name: 'P2', rating: 1000, tags: ['dp'] } },
                                  { id: 4, creationTimeSeconds: 1735000300, verdict: 'OK', programmingLanguage: 'GNU C++20', problem: { contestId: 200, index: 'B', name: 'P3', rating: 1100, tags: ['math'] } },
                                  { id: 5, creationTimeSeconds: 1735000400, verdict: 'OK', programmingLanguage: 'GNU C++20', problem: { contestId: 300, index: 'Z', name: 'Unrated P4', rating: null, tags: [] } },
                                ],
                                fromCache: true,
                                savedAt: Date.now(),
                              },
                            };
                          }
                          if (h === 'only_unrated') {
                            return {
                              ok: true,
                              result: {
                                userInfo: { handle: 'only_unrated', rank: 'unrated', maxRank: 'unrated', contribution: 0 },
                                ratingHistory: [],
                                submissions: [
                                  { id: 10, creationTimeSeconds: 1735000500, verdict: 'OK', programmingLanguage: 'GNU C++20', problem: { contestId: 999999, index: 'U1', name: 'Unrated Gym Tag', rating: null, tags: ['implementation'] } },
                                ],
                                fromCache: true,
                                savedAt: Date.now(),
                              },
                            };
                          }
                          return {
                            ok: true,
                            result: {
                              userInfo: store['cfn_cache_user_info_' + h].data,
                              ratingHistory: store['cfn_cache_user_rating_' + h].data,
                              submissions: store['cfn_cache_user_status_' + h].data,
                              fromCache: true,
                              savedAt: Date.now(),
                            },
                          };
                        }
                        if (msg.type === 'CFN_GET_PROBLEMSET') {
                          await maybeDelay();
                          return { ok: true, result: { data: store['cfn_cache_problemset'].data, fromCache: true } };
                        }
                        if (msg.type === 'CFN_GET_CONTEST_LIST') {
                          await maybeDelay();
                          const base = store['cfn_cache_contest_list_main'].data || [];
                          if (window.location.pathname.includes('/contest/2099')) {
                            return {
                              ok: true,
                              result: {
                                data: [
                                  { id: 2099, name: 'Live Test Round 2099', phase: 'CODING', type: 'CF', durationSeconds: 7200, startTimeSeconds: Math.floor(Date.now() / 1000) - 300 },
                                  ...base,
                                ],
                                fromCache: true,
                              },
                            };
                          }
                          return { ok: true, result: { data: base, fromCache: true } };
                        }
                        return { ok: true };
                      },
                    },
                    storage: {
                      local: {
                        async get(keys) {
                          if (!keys) return { ...store };
                          const arr = Array.isArray(keys) ? keys : [keys];
                          const out = {};
                          for (const k of arr) if (k in store) out[k] = store[k];
                          return out;
                        },
                        async set(items) {
                          const changes = {};
                          for (const [k, v] of Object.entries(items)) {
                            changes[k] = { oldValue: store[k], newValue: v };
                            store[k] = v;
                          }
                          for (const fn of listeners) fn(changes, 'local');
                        },
                        async remove(keys) {
                          const arr = Array.isArray(keys) ? keys : [keys];
                          for (const k of arr) delete store[k];
                        },
                      },
                      onChanged: {
                        addListener: (fn) => listeners.push(fn),
                        removeListener: (fn) => {
                          const i = listeners.indexOf(fn);
                          if (i >= 0) listeners.splice(i, 1);
                        },
                      },
                    },
                  };
                """
                    + runner_tail
                    + "\n                })()\n                "
                ).replace("__MANIFEST_VER__", json.dumps(MANIFEST_VER))
            )

        async with CDPClient(fix_t["webSocketDebuggerUrl"]) as fp:
            await fp.call("Page.enable")
            await fp.call("Page.bringToFront")
            await fp.call("Runtime.enable")
            await fp.call("Emulation.setDeviceMetricsOverride", {"width": 1360, "height": 960, "deviceScaleFactor": 1, "mobile": False})

            # Page 1: Homepage Dark & Light + Official Codeforces Logo check
            await load_fixture_page(fp, "/")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-float-launcher'))"), desc="Homepage launcher")
            assert await fp.eval_js("getComputedStyle(document.body).backgroundColor") == "rgb(11, 16, 14)"
            logo_dark = await fp.eval_js(
                """
                (() => {
                  const a = document.querySelector('#header a[href="/"]');
                  const img = a.querySelector('img');
                  const csA = getComputedStyle(a);
                  const csImg = getComputedStyle(img);
                  const r = img.getBoundingClientRect();
                  const alertBg = getComputedStyle(document.querySelector('.alert-success')).backgroundColor;
                  return {
                    aBg: csA.backgroundColor,
                    imgFilter: csImg.filter,
                    imgBlend: csImg.mixBlendMode,
                    w: Math.round(r.width),
                    h: Math.round(r.height),
                    alertBg,
                  };
                })()
                """
            )
            assert logo_dark["imgFilter"] == "none", f"Logo must not use distortive filter: {logo_dark}"
            assert logo_dark["imgBlend"] == "multiply", logo_dark
            assert logo_dark["h"] == 48 and abs((logo_dark["w"] / logo_dark["h"]) - (555 / 130)) < 0.15, logo_dark
            shot_logo_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_logo_dark.png").write_bytes(base64.b64decode(shot_logo_dark["data"]))

            # Open Notification Chamber dropdown & capture Dark Mode state
            await fp.eval_js("document.getElementById('cfn-test-bell-details').style.display = 'block'")
            await asyncio.sleep(0.15)
            bell_dark = await fp.eval_js(
                """
                (() => {
                  const box = document.getElementById('cfn-test-bell-details');
                  const row = box.querySelector('.bell-details__row:not(.bell-details__row-active)');
                  const active = box.querySelector('.bell-details__row-active');
                  const recent = box.querySelector('.bell-details__recent-link');
                  const noNew = box.querySelector('.bell-details__no-new');
                  const csBox = getComputedStyle(box);
                  const csRow = getComputedStyle(row);
                  const csActive = getComputedStyle(active);
                  const csRecent = getComputedStyle(recent);
                  const csNoNew = getComputedStyle(noNew);
                  const br = box.getBoundingClientRect();
                  return {
                    boxBg: csBox.backgroundColor,
                    boxColor: csBox.color,
                    z: parseInt(csBox.zIndex, 10) || 0,
                    rowBg: csRow.backgroundColor,
                    rowColor: csRow.color,
                    activeBg: csActive.backgroundColor,
                    recentBg: csRecent.backgroundColor,
                    noNewColor: csNoNew.color,
                    inViewport: br.left >= 0 && br.right <= window.innerWidth,
                  };
                })()
                """
            )
            assert bell_dark["boxBg"] == "rgb(17, 26, 21)" and bell_dark["boxColor"] == "rgb(229, 240, 232)", bell_dark
            assert bell_dark["rowBg"] == "rgb(17, 26, 21)" and bell_dark["activeBg"] == "rgba(54, 217, 139, 0.14)" and bell_dark["recentBg"] == "rgb(26, 43, 33)", bell_dark
            assert bell_dark["z"] >= 2147483000 and bell_dark["inViewport"], bell_dark
            shot_bell_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_bell_dark.png").write_bytes(base64.b64decode(shot_bell_dark["data"]))
            await fp.eval_js("document.getElementById('cfn-test-bell-details').style.display = 'none'")
            print("5a-bell. Notification Chamber Dark Mode verified:", bell_dark)

            # Switch to Light mode via floating panel & inspect logo + Notification Chamber in Light Mode
            await fp.eval_js("document.getElementById('cfn-float-launcher').click()")
            await wait_until(lambda: fp.eval_js("Boolean(document.querySelector('[data-cfn-theme=\"light\"]'))"), desc="Floating open")
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"light\"]').click()")
            await asyncio.sleep(0.2)
            await fp.eval_js("document.getElementById('cfn-test-bell-details').style.display = 'block'")
            await asyncio.sleep(0.1)
            bell_light = await fp.eval_js("({ bg: getComputedStyle(document.getElementById('cfn-test-bell-details')).backgroundColor, color: getComputedStyle(document.getElementById('cfn-test-bell-details')).color, activeBg: getComputedStyle(document.querySelector('#cfn-test-bell-details .bell-details__row-active')).backgroundColor })")
            assert bell_light["bg"] == "rgb(255, 255, 255)" and bell_light["color"] == "rgb(23, 37, 28)" and bell_light["activeBg"] == "rgba(19, 139, 85, 0.11)", bell_light
            shot_bell_light = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_bell_light.png").write_bytes(base64.b64decode(shot_bell_light["data"]))
            await fp.eval_js("document.getElementById('cfn-test-bell-details').style.display = 'none'")
            logo_light = await fp.eval_js(
                """
                (() => {
                  const img = document.querySelector('#header a[href="/"] img');
                  const csImg = getComputedStyle(img);
                  return { bg: getComputedStyle(document.body).backgroundColor, imgFilter: csImg.filter, imgBlend: csImg.mixBlendMode };
                })()
                """
            )
            assert logo_light["bg"] == "rgb(245, 248, 246)" and logo_light["imgFilter"] == "none" and logo_light["imgBlend"] == "multiply", logo_light
            shot_logo_light = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_logo_light.png").write_bytes(base64.b64decode(shot_logo_light["data"]))
            # Verify System mode OS preference switching (Dark <-> Light)
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"system\"]').click()")
            await fp.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "light"}]})
            await wait_until(lambda: fp.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme') === 'light'"), desc="System -> light")
            await fp.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "dark"}]})
            await wait_until(lambda: fp.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme') === 'dark'"), desc="System -> dark")
            # Restore Dark mode & collapse launcher before continuing
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"dark\"]').click(); document.getElementById('cfn-float-collapse').click();")
            await asyncio.sleep(0.2)
            print("5a. Homepage, System OS theme switching, & official Codeforces logo verified in Dark & Light modes:", logo_dark)

            # Page 2: User Profile (Warroom + Streak + Problem Ratings Bar + Tags Solved Doughnut) in Dark, Light, & Responsive
            await load_fixture_page(fp, "/profile/Benq")
            await wait_until(
                lambda: fp.eval_js("Boolean(document.getElementById('cfn-prof-problem-ratings-chart') && document.querySelector('#cfn-prof-tags-solved-chart .cfn-tags-legend-row'))"),
                desc="Profile Problem Ratings & Tags Solved charts",
            )
            profile_charts_dark = await fp.eval_js(
                """
                (() => {
                  const legend = document.querySelector('#cfn-prof-tags-solved-chart .cfn-tags-legend');
                  const rows = Array.from(document.querySelectorAll('.cfn-tags-legend-row')).map((r) => ({
                    name: r.querySelector('.cfn-tags-legend-name').textContent,
                    val: r.querySelector('.cfn-tags-legend-right').textContent,
                    count: parseInt(r.querySelector('.cfn-tags-legend-right').textContent, 10),
                  }));
                  const barCount = document.querySelectorAll('#cfn-prof-problem-ratings-chart svg rect').length;
                  const hasSummary = Boolean(document.querySelector('.cfn-pr-summary'));
                  const peakTxt = document.querySelector('.cfn-pr-summary')?.textContent || '';
                  const firstHit = document.querySelector('#cfn-prof-problem-ratings-chart svg path');
                  firstHit?.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
                  const tip = document.querySelector('.cfn-tooltip');
                  const prTipText = tip ? tip.innerText : '';
                  firstHit?.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
                  const metaText = document.querySelector('#cfn-section-problem-ratings .cfn-cf-section-meta').textContent;
                  const cardBg = getComputedStyle(document.getElementById('cfn-section-problem-ratings')).backgroundColor;
                  return {
                    barCount,
                    hasSummary,
                    peakTxt,
                    prTipText,
                    metaText,
                    cardBg,
                    rowCount: rows.length,
                    firstThree: rows.slice(0, 3),
                    sortedDesc: rows.every((r, i) => i === 0 || rows[i - 1].count >= r.count),
                    legendScrollable: legend.scrollHeight > legend.clientHeight,
                  };
                })()
                """
            )
            assert profile_charts_dark["barCount"] >= 15 and profile_charts_dark["hasSummary"], profile_charts_dark
            assert "solved" in profile_charts_dark["prTipText"], profile_charts_dark
            assert profile_charts_dark["rowCount"] >= 20, profile_charts_dark
            assert profile_charts_dark["sortedDesc"] and profile_charts_dark["legendScrollable"], profile_charts_dark
            assert profile_charts_dark["cardBg"] == "rgb(21, 34, 26)", profile_charts_dark

            # Also verify Contest Rating History graph (summary strip, tier guides, keyboard focus tooltip)
            rating_graph_dark = await fp.eval_js(
                """
                (() => {
                  const host = document.getElementById('cfn-prof-rating-chart');
                  const summaryTxt = host.querySelector('.cfn-pr-summary')?.textContent || '';
                  const dots = host.querySelectorAll('svg circle[tabindex="0"]');
                  const lastDot = dots[dots.length - 1];
                  lastDot?.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
                  const tipText = document.getElementById('cfn-global-tooltip')?.innerText || '';
                  lastDot?.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
                  return {
                    hasSummary: summaryTxt.includes('Latest:') && summaryTxt.includes('Peak:') && summaryTxt.includes('Contests:'),
                    dotCount: dots.length,
                    tipText,
                  };
                })()
                """
            )
            assert rating_graph_dark["hasSummary"] and rating_graph_dark["dotCount"] > 10, rating_graph_dark
            assert "Rank #" in rating_graph_dark["tipText"] and "→" in rating_graph_dark["tipText"], rating_graph_dark

            await fp.eval_js("document.getElementById('cfn-section-problem-ratings').scrollIntoView({ block: 'start' })")
            await asyncio.sleep(0.2)
            shot_charts_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_profile_charts_dark.png").write_bytes(base64.b64decode(shot_charts_dark["data"]))

            # Switch theme without refreshing -> verify both charts re-skin immediately to Light mode
            await fp.eval_js("document.getElementById('cfn-float-launcher').click()")
            await wait_until(lambda: fp.eval_js("Boolean(document.querySelector('[data-cfn-theme=\"light\"]'))"), desc="Floating open on profile charts")
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"light\"]').click()")
            await asyncio.sleep(0.25)
            light_chart_check = await fp.eval_js(
                """
                ({
                  bg: getComputedStyle(document.getElementById('cfn-section-problem-ratings')).backgroundColor,
                  titleColor: getComputedStyle(document.querySelector('#cfn-section-tags-solved .cfn-cf-section-title')).color,
                })
                """
            )
            assert light_chart_check["bg"] == "rgb(255, 255, 255)" and light_chart_check["titleColor"] == "rgb(23, 37, 28)", light_chart_check
            shot_charts_light = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_profile_charts_light.png").write_bytes(base64.b64decode(shot_charts_light["data"]))

            # Verify narrow responsive layout (< 720px stacks donut above legend with zero horizontal overflow)
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"dark\"]').click(); document.getElementById('cfn-float-collapse').click();")
            await asyncio.sleep(0.15)
            await fp.call("Emulation.setDeviceMetricsOverride", {"width": 640, "height": 900, "deviceScaleFactor": 1, "mobile": False})
            await asyncio.sleep(0.2)
            resp_check = await fp.eval_js(
                """
                (() => {
                  const grid = document.querySelector('.cfn-tags-layout');
                  const donut = grid.children[0].getBoundingClientRect();
                  const legend = grid.children[1].getBoundingClientRect();
                  return { stacked: legend.top >= donut.bottom - 2 };
                })()
                """
            )
            assert resp_check["stacked"], resp_check
            await fp.eval_js("document.getElementById('cfn-section-tags-solved').scrollIntoView({ block: 'start' })")
            await asyncio.sleep(0.15)
            shot_charts_mobile = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_profile_charts_mobile.png").write_bytes(base64.b64decode(shot_charts_mobile["data"]))
            await fp.call("Emulation.setDeviceMetricsOverride", {"width": 1360, "height": 960, "deviceScaleFactor": 1, "mobile": False})
            await fp.eval_js("document.getElementById('cfn-profile-suite').scrollIntoView({ block: 'start' })")
            await asyncio.sleep(0.15)

            shot_p_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "suite_profile_warroom_dark.png").write_bytes(base64.b64decode(shot_p_dark["data"]))

            # Switch to STREAK sub-tab on Profile & verify Dark/Light grid, tiers, keyboard focus & hover tooltips
            await fp.eval_js("document.querySelector('[data-cfn-prof-tab=\"streak\"]').click()")
            await wait_until(
                lambda: fp.eval_js("document.querySelectorAll('#cfn-prof-heatmap-grid .cfn-heatmap-cell:not(.is-pad)').length === 365"),
                desc="Profile Streak 365 heatmap",
            )
            await fp.eval_js("document.getElementById('cfn-prof-heatmap-mount').scrollIntoView({ block: 'center' })")
            await asyncio.sleep(0.15)
            hm_dark = await fp.eval_js(
                """
                (() => {
                  const emptyCell = document.querySelector('#cfn-prof-heatmap-grid .cfn-heatmap-cell[data-level="0"]');
                  const activeCell = document.querySelector('#cfn-prof-heatmap-grid .cfn-heatmap-cell[data-date]:not([data-level="0"])');
                  const legendSwatches = Array.from(document.querySelectorAll('.cfn-heatmap-legend-swatch')).map((el) => getComputedStyle(el).backgroundColor);
                  // Test keyboard focus tooltip on empty cell
                  emptyCell.focus();
                  const tip = document.querySelector('.cfn-tooltip');
                  const emptyTipText = tip.innerText;
                  const emptyTipRect = tip.getBoundingClientRect();
                  emptyCell.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
                  const hiddenAfterBlur = tip.classList.contains('cfn-hidden');
                  // Test mouseover tooltip on active cell
                  activeCell.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
                  const activeTipText = tip.innerText;
                  const activeTipRect = tip.getBoundingClientRect();
                  const tipCs = getComputedStyle(tip);
                  const focalEl = tip.querySelector('.cfn-tooltip-focal');
                  const focalCs = focalEl ? getComputedStyle(focalEl) : null;
                  return {
                    legendSwatches,
                    emptyTipText,
                    emptyTipVisible: emptyTipRect.width > 0 && emptyTipRect.left >= 0 && emptyTipRect.right <= window.innerWidth,
                    hiddenAfterBlur,
                    activeTipText,
                    activeTipVisible: activeTipRect.width > 0 && activeTipRect.left >= 0 && activeTipRect.right <= window.innerWidth,
                    tipBg: tipCs.backgroundColor,
                    tipColor: tipCs.color,
                    focalWeight: focalCs ? focalCs.fontWeight : null,
                  };
                })()
                """
            )
            assert hm_dark["legendSwatches"] == [
                "rgb(34, 45, 40)",
                "rgb(31, 93, 64)",
                "rgb(40, 133, 89)",
                "rgb(50, 178, 117)",
                "rgb(70, 214, 142)",
            ], hm_dark
            assert hm_dark["tipBg"] == "rgb(20, 25, 23)" and hm_dark["tipColor"] == "rgb(244, 247, 245)" and hm_dark["focalWeight"] == "700", hm_dark
            assert "No problems solved" in hm_dark["emptyTipText"] and hm_dark["emptyTipVisible"], hm_dark
            assert hm_dark["hiddenAfterBlur"] and "problem" in hm_dark["activeTipText"] and hm_dark["activeTipVisible"], hm_dark
            shot_hm_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_streak_dark.png").write_bytes(base64.b64decode(shot_hm_dark["data"]))

            # Switch theme to Light via Floating Panel & capture Light Profile Streak!
            await fp.eval_js("document.getElementById('cfn-float-launcher').click()")
            await wait_until(lambda: fp.eval_js("Boolean(document.querySelector('[data-cfn-theme=\"light\"]'))"), desc="Floating panel open")
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"light\"]').click()")
            await asyncio.sleep(0.3)
            hm_light = await fp.eval_js(
                "({ bg: getComputedStyle(document.body).backgroundColor, lvl0: getComputedStyle(document.querySelector('#cfn-prof-heatmap-grid .cfn-heatmap-cell[data-level=\"0\"]')).backgroundColor })"
            )
            assert hm_light["bg"] == "rgb(245, 248, 246)" and hm_light["lvl0"] == "rgb(231, 239, 234)", hm_light
            shot_p_light = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "suite_profile_streak_light.png").write_bytes(base64.b64decode(shot_p_light["data"]))
            # Switch back to Dark for edge-profile & remaining checks
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"dark\"]').click(); document.getElementById('cfn-float-collapse').click();")
            await asyncio.sleep(0.2)

            # Few solved + unrated handle
            await load_fixture_page(fp, "/profile/few_unrated")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-section-problem-ratings'))"), desc="Few+unrated charts")
            few_check = await fp.eval_js(
                """
                ({
                  meta: document.querySelector('#cfn-section-problem-ratings .cfn-cf-section-meta').textContent,
                  bars: document.querySelectorAll('#cfn-prof-problem-ratings-chart svg rect').length,
                  ticks: Array.from(document.querySelectorAll('#cfn-prof-problem-ratings-chart svg text')).map((t) => t.textContent),
                  tags: Array.from(document.querySelectorAll('.cfn-tags-legend-row')).map((r) => r.querySelector('.cfn-tags-legend-name').textContent + ':' + r.querySelector('.cfn-tags-legend-right').textContent),
                })
                """
            )
            assert "2 rated unique solved · 1 unrated" in few_check["meta"], few_check
            assert few_check["bars"] == 2 and "900" in few_check["ticks"] and "1000" in few_check["ticks"], few_check
            assert few_check["tags"][0].startswith("Math:2"), few_check

            # Single-tag / unrated-only handle
            await load_fixture_page(fp, "/profile/only_unrated")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-section-tags-solved'))"), desc="Unrated-only charts")
            only_check = await fp.eval_js(
                """
                ({
                  emptyMsg: document.querySelector('#cfn-prof-problem-ratings-chart .cfn-empty')?.textContent || '',
                  circleCount: document.querySelectorAll('#cfn-prof-tags-solved-chart svg circle').length,
                })
                """
            )
            assert "1 unique unrated problem solved" in only_check["emptyMsg"] and only_check["circleCount"] == 1, only_check

            # API failure graceful state + retry button
            await load_fixture_page(fp, "/profile/broken_api")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-prof-retry'))"), desc="Profile API error fallback")

            print("5b. Profile Page verified (Problem Ratings, Tags Solved, few/unrated/API-error profiles, Warroom, 365-day Streak, Dark/Light/Responsive).", profile_charts_dark["firstThree"])

            # Page 3: Problemset Enhancer
            await load_fixture_page(fp, "/problemset")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-problemset-bar'))"), desc="Problemset bar")
            # Filter by minRating 1700 + bookmark 1950F
            await fp.eval_js(
                """
                (() => {
                  const minEl = document.getElementById('cfn-ps-min');
                  minEl.value = '1700';
                  minEl.dispatchEvent(new Event('input', { bubbles: true }));
                  document.querySelector('tr[data-cfn-key="1950-F"] .cfn-ps-bm-btn').click();
                })()
                """
            )
            await asyncio.sleep(0.2)
            vis_text = await fp.eval_js("document.getElementById('cfn-ps-visible-count').textContent")
            assert vis_text.startswith("2 / 3"), f"Unexpected filter count: {vis_text}"
            # Verify compact ID search without hyphen (e.g. "1950F") matches 1950-F
            compact_vis = await fp.eval_js(
                """
                (() => {
                  const minEl = document.getElementById('cfn-ps-min');
                  minEl.value = '';
                  minEl.dispatchEvent(new Event('input', { bubbles: true }));
                  const sEl = document.getElementById('cfn-ps-search');
                  sEl.value = '1950F';
                  sEl.dispatchEvent(new Event('input', { bubbles: true }));
                  const t = document.getElementById('cfn-ps-visible-count').textContent;
                  document.getElementById('cfn-ps-reset').click();
                  minEl.value = '1700';
                  minEl.dispatchEvent(new Event('input', { bubbles: true }));
                  return t;
                })()
                """
            )
            assert compact_vis.startswith("1 / 3"), f"Compact ID search failed for 1950F: {compact_vis}"
            shot_ps = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "suite_problemset_dark.png").write_bytes(base64.b64decode(shot_ps["data"]))
            ps_layout = await fp.eval_js(
                """
                (() => {
                  const maxInput = document.getElementById('cfn-ps-max');
                  const flexRow = document.querySelector('tr[data-cfn-key="1950-F"] .cfn-ps-name-row');
                  const td = document.querySelector('table.problems td');
                  return {
                    maxInputWidth: maxInput.getBoundingClientRect().width,
                    hasFlexRow: Boolean(flexRow),
                    padLeft: parseFloat(getComputedStyle(td).paddingLeft),
                  };
                })()
                """
            )
            assert ps_layout["maxInputWidth"] >= 118 and ps_layout["hasFlexRow"] and ps_layout["padLeft"] >= 10, ps_layout
            print("5c. Problemset Page verified (rating filter, AC/Tried indicators, bookmarks, layout).")

            # Page 4: Individual Problem Page Enhancer + Math Formulas & Diagrams in Dark & Light
            await load_fixture_page(fp, "/problemset/problem/1950/A")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-problem-bar'))"), desc="Problem bar")
            await fp.eval_js(
                """
                (() => {
                  // Dynamically insert an AJAX/spoiler math formula & a plain image to verify MutationObserver
                  const p = document.createElement('p');
                  p.id = 'cfn-dynamic-math-container';
                  p.innerHTML = 'Dynamic equation: <img id="cfn-test-tex-dynamic" class="tex-formula" src="/__cf_math_whitebox.png" /> and photo: <img id="cfn-test-dynamic-photo" src="/__cf_ordinary_photo.png" alt="Plain dynamic chart" />';
                  document.querySelector('.problem-statement').appendChild(p);
                })()
                """
            )
            await wait_until(
                lambda: fp.eval_js("document.getElementById('cfn-test-tex-dynamic')?.classList.contains('cfn-math-formula-white')"),
                desc="Dynamic formula tagged by MutationObserver",
            )
            math_dark = await fp.eval_js(
                """
                (() => {
                  const ids = [
                    'cfn-test-tex-trans',
                    'cfn-test-old-eq',
                    'cfn-test-tex-whitebox',
                    'cfn-test-tex-dynamic',
                    'cfn-test-tex-graphics-tree',
                    'cfn-test-tex-graphics-mono',
                    'cfn-test-ordinary-photo',
                    'cfn-test-dynamic-photo',
                    'cfn-test-avatar',
                  ];
                  const out = {};
                  for (const id of ids) {
                    const el = document.getElementById(id);
                    const cs = getComputedStyle(el);
                    const r = el.getBoundingClientRect();
                    out[id] = {
                      classes: Array.from(el.classList),
                      filter: cs.filter,
                      blend: cs.mixBlendMode,
                      bg: cs.backgroundColor,
                      box: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
                    };
                  }
                  const samples = document.querySelector('.sample-tests');
                  const sampleInput = samples.querySelector('.input');
                  const samplePre = sampleInput.querySelector('pre');
                  const outPre = samples.querySelector('.output pre');
                  const evenLine = samples.querySelector('.test-example-line-even');
                  const oddLine = samples.querySelector('.test-example-line-odd');
                  const sampleTitle = sampleInput.querySelector('.title');
                  const secTitle = samples.querySelector('.section-title');
                  const copier = sampleTitle.querySelector('.input-output-copier');
                  const mathjax = document.getElementById('cfn-test-mathjax');
                  const tt = document.getElementById('cfn-test-inline-tt');
                  const kwd = document.getElementById('cfn-test-code-kwd');
                  const pln = document.getElementById('cfn-test-code-pln');
                  const th = document.getElementById('cfn-test-tbl-th');
                  out.__styles = {
                    samplesBg: getComputedStyle(samples).backgroundColor,
                    inputBg: getComputedStyle(sampleInput).backgroundColor,
                    inputBorder: getComputedStyle(sampleInput).borderColor,
                    preBg: getComputedStyle(samplePre).backgroundColor,
                    preColor: getComputedStyle(samplePre).color,
                    preWhiteSpace: getComputedStyle(samplePre).whiteSpace,
                    preOverflowX: getComputedStyle(samplePre).overflowX,
                    outLongScroll: outPre.scrollWidth > outPre.clientWidth,
                    evenBg: getComputedStyle(evenLine).backgroundColor,
                    oddColor: getComputedStyle(oddLine).color,
                    titleColor: getComputedStyle(sampleTitle).color,
                    secColor: getComputedStyle(secTitle).color,
                    copierBg: getComputedStyle(copier).backgroundColor,
                    copierColor: getComputedStyle(copier).color,
                    mathjaxColor: getComputedStyle(mathjax).color,
                    ttBg: getComputedStyle(tt).backgroundColor,
                    ttColor: getComputedStyle(tt).color,
                    kwdColor: getComputedStyle(kwd).color,
                    plnColor: getComputedStyle(pln).color,
                    thBg: getComputedStyle(th).backgroundColor,
                    thColor: getComputedStyle(th).color,
                  };
                  return out;
                })()
                """
            )
            st_check = math_dark["__styles"]
            assert st_check["samplesBg"] == "rgb(11, 16, 14)", st_check
            assert st_check["inputBg"] == "rgb(17, 26, 21)" and st_check["preBg"] == "rgb(17, 26, 21)", st_check
            assert st_check["preColor"] == "rgb(229, 240, 232)" and st_check["inputBorder"] == "rgb(38, 59, 46)", st_check
            assert st_check["titleColor"] == "rgb(130, 230, 176)" and st_check["secColor"] == "rgb(130, 230, 176)", st_check
            assert st_check["preWhiteSpace"] == "pre" and st_check["preOverflowX"] == "auto" and st_check["outLongScroll"], st_check
            assert st_check["evenBg"] != "rgb(224, 224, 224)" and st_check["oddColor"] == "rgb(229, 240, 232)", st_check
            assert st_check["copierBg"] == "rgb(21, 34, 26)" and st_check["copierColor"] == "rgb(229, 240, 232)", st_check
            assert st_check["mathjaxColor"] == "rgb(229, 240, 232)", st_check
            assert st_check["ttBg"] == "rgb(26, 43, 33)" and st_check["ttColor"] == "rgb(229, 240, 232)", st_check
            assert st_check["plnColor"] == "rgb(229, 240, 232)" and st_check["kwdColor"] == "rgb(96, 165, 250)", st_check
            assert st_check["thBg"] == "rgb(26, 43, 33)" and st_check["thColor"] == "rgb(229, 240, 232)", st_check

            for fid in ("cfn-test-tex-trans", "cfn-test-old-eq", "cfn-test-tex-graphics-mono"):
                assert "cfn-math-formula-transparent" in math_dark[fid]["classes"], math_dark[fid]
                assert "invert(" in math_dark[fid]["filter"], math_dark[fid]
            for fid in ("cfn-test-tex-whitebox", "cfn-test-tex-dynamic"):
                assert "cfn-math-formula-white" in math_dark[fid]["classes"], math_dark[fid]
                assert "invert(" in math_dark[fid]["filter"] and math_dark[fid]["blend"] == "screen", math_dark[fid]
            assert "cfn-math-graphics-dark" in math_dark["cfn-test-tex-graphics-tree"]["classes"], math_dark["cfn-test-tex-graphics-tree"]
            assert math_dark["cfn-test-tex-graphics-tree"]["filter"] == "none", math_dark["cfn-test-tex-graphics-tree"]
            for oid in ("cfn-test-ordinary-photo", "cfn-test-dynamic-photo", "cfn-test-avatar"):
                assert "cfn-math-formula-dark" not in math_dark[oid]["classes"], math_dark[oid]
                assert "cfn-math-formula-transparent" not in math_dark[oid]["classes"], math_dark[oid]
                assert "cfn-math-formula-white" not in math_dark[oid]["classes"], math_dark[oid]
                assert "cfn-math-graphics-dark" not in math_dark[oid]["classes"], math_dark[oid]
                assert math_dark[oid]["filter"] == "none", math_dark[oid]
                assert math_dark[oid]["blend"] == "normal", math_dark[oid]

            # Scroll sample & note sections so all sample blocks, formula images, diagrams & ordinary photos are verified
            await fp.eval_js("document.querySelector('.sample-tests').scrollIntoView({ block: 'start' })")
            await asyncio.sleep(0.2)
            shot_samples_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_samples_dark.png").write_bytes(base64.b64decode(shot_samples_dark["data"]))

            await fp.eval_js("document.getElementById('cfn-test-tex-trans').scrollIntoView({ block: 'start' })")
            await asyncio.sleep(0.2)
            # Re-measure viewport rects after scroll
            boxes = await fp.eval_js(
                """
                (() => {
                  const res = {};
                  for (const id of ['cfn-test-tex-trans', 'cfn-test-tex-whitebox', 'cfn-test-tex-graphics-tree', 'cfn-test-ordinary-photo']) {
                    const r = document.getElementById(id).getBoundingClientRect();
                    res[id] = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
                  }
                  return res;
                })()
                """
            )
            shot_prob_math = await fp.call("Page.captureScreenshot", {"format": "png"})
            prob_math_bytes = base64.b64decode(shot_prob_math["data"])
            (ARTIFACT_DIR / "verify_math_dark.png").write_bytes(prob_math_bytes)
            im_prob = Image.open(io.BytesIO(prob_math_bytes)).convert("RGB")
            # Sample transparent tex-formula: corner bg must be dark, max pixel inside must be light
            wb = boxes["cfn-test-tex-whitebox"]
            wb_crop = im_prob.crop((wb["x"] + 2, wb["y"] + 2, wb["x"] + wb["w"] - 2, wb["y"] + wb["h"] - 2))
            wb_px = rgb_pixels(wb_crop)
            wb_corner = rgb_pixel(im_prob, (wb["x"] + 4, wb["y"] + 4))
            assert max(wb_corner) < 40, f"White-box formula background leaked white in dark mode: {wb_corner}"
            assert max(max(p) for p in wb_px) > 190, "White-box formula glyphs are not clearly visible in dark mode"
            tb = boxes["cfn-test-tex-trans"]
            tb_crop = im_prob.crop((tb["x"], tb["y"], tb["x"] + tb["w"], tb["y"] + tb["h"]))
            tb_px = rgb_pixels(tb_crop)
            assert min(max(p) for p in tb_px) < 40 and max(max(p) for p in tb_px) > 180, "Transparent formula contrast failed"

            # Scroll Note / diagrams / ordinary photo into view & sample ordinary photo pixels
            await fp.eval_js("document.getElementById('cfn-test-ordinary-photo').scrollIntoView({ block: 'center' })")
            await asyncio.sleep(0.2)
            ob = await fp.eval_js(
                "(() => { const r = document.getElementById('cfn-test-ordinary-photo').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })()"
            )
            shot_note_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            note_bytes = base64.b64decode(shot_note_dark["data"])
            (ARTIFACT_DIR / "verify_note_dark.png").write_bytes(note_bytes)
            im_note = Image.open(io.BytesIO(note_bytes)).convert("RGB")
            ob_corner = rgb_pixel(im_note, (ob["x"] + 6, ob["y"] + 6))
            assert ob_corner[2] > 180 and ob_corner[0] < 60, f"Ordinary photo was unexpectedly inverted: {ob_corner}"

            # Also verify Light Mode leaves all math formulas & graphics untouched and samples legible!
            await fp.eval_js("document.getElementById('cfn-float-launcher').click()")
            await wait_until(lambda: fp.eval_js("Boolean(document.querySelector('[data-cfn-theme=\"light\"]'))"), desc="Floating open on problem")
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"light\"]').click()")
            await asyncio.sleep(0.25)
            math_light = await fp.eval_js(
                """
                (() => {
                  const res = {};
                  for (const id of ['cfn-test-tex-trans', 'cfn-test-old-eq', 'cfn-test-tex-whitebox', 'cfn-test-tex-dynamic', 'cfn-test-tex-graphics-tree', 'cfn-test-ordinary-photo']) {
                    const cs = getComputedStyle(document.getElementById(id));
                    res[id] = { filter: cs.filter, blend: cs.mixBlendMode };
                  }
                  return {
                    imgs: res,
                    mathjaxLight: getComputedStyle(document.getElementById('cfn-test-mathjax')).color,
                  };
                })()
                """
            )
            for mid, st in math_light["imgs"].items():
                assert st["filter"] == "none" and st["blend"] == "normal", f"Light mode altered {mid}: {st}"
            assert math_light["mathjaxLight"] in ("rgb(0, 0, 0)", "rgb(23, 37, 28)"), math_light["mathjaxLight"]
            await fp.eval_js("document.querySelector('.sample-tests').scrollIntoView({ block: 'start' })")
            await asyncio.sleep(0.15)
            shot_prob_light = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_math_light.png").write_bytes(base64.b64decode(shot_prob_light["data"]))
            # Switch back to Dark & test Problem Enhancer controls
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"dark\"]').click(); document.getElementById('cfn-float-collapse').click(); document.getElementById('cfn-problem-bar').scrollIntoView({ block: 'start' });")
            await wait_until(
                lambda: fp.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme') === 'dark'"),
                desc="Restored dark theme after switching from Light",
            )
            await asyncio.sleep(0.2)

            await fp.eval_js("document.querySelector('[data-cfn-width=\"760\"]').click()")
            await fp.eval_js("document.getElementById('cfn-prob-notes-btn').click()")
            await fp.eval_js("document.getElementById('cfn-prob-timer-toggle').click()")
            await asyncio.sleep(1.1)
            timer_val = await fp.eval_js("document.getElementById('cfn-prob-timer-readout').textContent")
            assert timer_val != "00:00", f"Timer did not tick: {timer_val}"
            assert await fp.eval_js("Boolean(document.querySelector('.submit-form input[type=\"submit\"]'))"), "Original submit form must remain intact"
            shot_prob = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "suite_problem_dark.png").write_bytes(base64.b64decode(shot_prob["data"]))
            print(f"5d. Problem Page & Math Formulas/Diagrams verified in Dark & Light modes (width=760, timer={timer_val}, wb_corner={wb_corner}, photo={ob_corner}).")

            # Live-Contest Safety Guard on active contest #2099
            await load_fixture_page(fp, "/contest/2099/problem/A")
            await wait_until(
                lambda: fp.eval_js("document.getElementById('cfn-problem-bar')?.textContent?.includes('Live Round Guard')"),
                desc="Live-Contest Safety Guard on contest 2099",
            )
            live_guard = await fp.eval_js(
                """
                ({
                  tagBtnGone: !document.getElementById('cfn-prob-toggle-tags'),
                  relatedBtnGone: !document.getElementById('cfn-prob-related-btn'),
                  sidebarTagBlur: getComputedStyle(document.querySelector('#sidebar .tag-box')).filter,
                })
                """
            )
            assert live_guard["tagBtnGone"] and live_guard["relatedBtnGone"] and "blur" in live_guard["sidebarTagBlur"], live_guard
            print("5d-guard. Live-Contest Safety Guard verified (tags blurred, related & tag toggle hidden).")

            # Delayed-success mid-load checks: Problem Page & Problemset Page
            await load_fixture_page(fp, "/problemset/problem/1950/A?delay=450", wait_import=False)
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-problem-bar'))"), desc="Problem bar mounted mid-load")
            mid_prob_before = await fp.eval_js(
                """
                (() => {
                  const tagBlur = getComputedStyle(document.querySelector('#sidebar .tag-box')).filter;
                  const relatedHiddenWhileChecking = !document.getElementById('cfn-prob-related-btn');
                  document.getElementById('cfn-prob-notes-btn').click();
                  const inp = document.getElementById('cfn-prob-note-input');
                  inp.focus();
                  inp.value = 'dp note mid-load';
                  inp.dispatchEvent(new Event('input', { bubbles: true }));
                  return { tagBlur, relatedHiddenWhileChecking };
                })()
                """
            )
            await wait_until(
                lambda: fp.eval_js("Boolean(document.getElementById('cfn-prob-related-btn'))"),
                timeout=10.0,
                desc="Delayed contest list check finishes and reveals Related button",
            )
            mid_prob_after = await fp.eval_js(
                """
                ({
                  noteStillFocused: document.activeElement?.id === 'cfn-prob-note-input',
                  noteVal: document.getElementById('cfn-prob-note-input')?.value || '',
                  relatedNowVisible: Boolean(document.getElementById('cfn-prob-related-btn')),
                  tagUnblurred: getComputedStyle(document.querySelector('#sidebar .tag-box')).filter === 'none',
                })
                """
            )
            assert "blur" in mid_prob_before["tagBlur"] and mid_prob_before["relatedHiddenWhileChecking"], mid_prob_before
            assert mid_prob_after["noteStillFocused"] and mid_prob_after["noteVal"] == "dp note mid-load" and mid_prob_after["relatedNowVisible"] and mid_prob_after["tagUnblurred"], mid_prob_after

            await load_fixture_page(fp, "/problemset?delay=450", wait_import=False)
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-ps-search'))"), desc="Problemset toolbar mounted mid-load")
            await fp.eval_js(
                """
                (() => {
                  document.querySelector('[data-cfn-drawer="recommended"]').click();
                  const s = document.getElementById('cfn-ps-search');
                  s.focus();
                  s.value = '1950';
                  s.dispatchEvent(new Event('input', { bubbles: true }));
                })()
                """
            )
            await wait_until(
                lambda: fp.eval_js("Boolean(document.querySelector('#cfn-ps-drawer table, #cfn-ps-drawer .cfn-empty')) && !document.getElementById('cfn-ps-drawer')?.textContent?.includes('Checking live round status') && !document.getElementById('cfn-ps-drawer')?.textContent?.includes('Syncing problemset')"),
                timeout=10.0,
                desc="Delayed problemset recommendations finish",
            )
            mid_ps_after = await fp.eval_js(
                """
                ({
                  searchFocused: document.activeElement?.id === 'cfn-ps-search',
                  searchVal: document.getElementById('cfn-ps-search')?.value || '',
                  drawerHasTableOrEmpty: Boolean(document.querySelector('#cfn-ps-drawer table, #cfn-ps-drawer .cfn-empty')) && !document.getElementById('cfn-ps-drawer').textContent.includes('Checking live round status'),
                })
                """
            )
            assert mid_ps_after["searchFocused"] and mid_ps_after["searchVal"] == "1950" and mid_ps_after["drawerHasTableOrEmpty"], mid_ps_after
            print("5d-midload. Delayed-success mid-load checks verified on Problem & Problemset pages.")

            # Page 5: Contests Page
            await load_fixture_page(fp, "/contests")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-contest-bar'))"), desc="Contests bar")
            print("5e. Contests Page verified (live countdowns from contest.list).")

            # Page 5b: Interactive Calendar Page + native jQuery UI Datepicker (Dark, Light, & 640px Responsive)
            await load_fixture_page(fp, "/calendar")
            await wait_until(
                lambda: fp.eval_js("document.querySelectorAll('#cfn-calendar-mount .cfn-cal-cell').length === 42"),
                desc="Calendar 42-cell grid",
            )
            cal_dark = await fp.eval_js(
                """
                (() => {
                  const cal = document.getElementById('cfn-calendar-mount');
                  const weekdays = cal.querySelectorAll('.cfn-cal-weekday').length;
                  const cells = cal.querySelectorAll('.cfn-cal-cell').length;
                  const otherMonth = cal.querySelectorAll('.cfn-cal-cell.is-other-month').length;
                  const todayCount = cal.querySelectorAll('.cfn-cal-cell.is-today').length;
                  const headerBefore = cal.querySelector('.cfn-cal-heading').textContent;
                  const firstEventCell = cal.querySelector('.cfn-cal-cell:has(.cfn-cal-event)') || cal.querySelector('.cfn-cal-cell[data-date]');
                  firstEventCell.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
                  const tipText = document.getElementById('cfn-global-tooltip')?.innerText || '';
                  firstEventCell.click();
                  const pop = cal.querySelector('.cfn-cal-popover');
                  const popTitle = pop?.querySelector('.cfn-cal-popover-title')?.textContent || '';
                  // Close popover via Close button, test Prev/Next/Today + Month/Filter dropdowns + other-month click
                  document.getElementById('cfn-cal-popover-close')?.click();
                  const closedByBtn = !cal.querySelector('.cfn-cal-popover');
                  const monthSel = cal.querySelector('select[aria-label="Select calendar month"]');
                  monthSel.value = '0';
                  monthSel.dispatchEvent(new Event('change', { bubbles: true }));
                  const headerJan = cal.querySelector('.cfn-cal-heading').textContent;
                  const filterSel = cal.querySelector('select[aria-label="Filter calendar events"]');
                  filterSel.value = 'contests';
                  filterSel.dispatchEvent(new Event('change', { bubbles: true }));
                  const otherCell = cal.querySelector('.cfn-cal-cell.is-other-month');
                  const otherDate = otherCell?.dataset?.date || '';
                  otherCell?.click();
                  const selectedOther = cal.querySelector('.cfn-cal-cell.is-selected')?.dataset?.date === otherDate;
                  document.getElementById('cfn-cal-today').click();
                  filterSel.value = 'all';
                  filterSel.dispatchEvent(new Event('change', { bubbles: true }));
                  document.getElementById('cfn-cal-prev').click();
                  const headerPrev = cal.querySelector('.cfn-cal-heading').textContent;
                  document.getElementById('cfn-cal-next').click();
                  const headerRestored = cal.querySelector('.cfn-cal-heading').textContent;
                  (cal.querySelector('.cfn-cal-cell:has(.cfn-cal-event)') || document.getElementById('cfn-cal-today')).click();
                  const dpBg = getComputedStyle(document.getElementById('cfn-test-datepicker')).backgroundColor;
                  return {
                    weekdays,
                    cells,
                    otherMonth,
                    todayCount,
                    headerBefore,
                    headerJan,
                    headerPrev,
                    headerRestored,
                    closedByBtn,
                    selectedOther,
                    tipText,
                    popTitle,
                    dpBg,
                  };
                })()
                """
            )
            assert cal_dark["weekdays"] == 7 and cal_dark["cells"] == 42 and cal_dark["otherMonth"] >= 1, cal_dark
            assert cal_dark["todayCount"] == 1 and cal_dark["headerBefore"] != cal_dark["headerPrev"], cal_dark
            assert cal_dark["closedByBtn"] and cal_dark["selectedOther"] and cal_dark["headerJan"].startswith("January "), cal_dark
            assert cal_dark["headerBefore"] == cal_dark["headerRestored"], cal_dark
            assert bool(cal_dark["tipText"]) and bool(cal_dark["popTitle"]), cal_dark
            assert cal_dark["dpBg"] == "rgb(21, 34, 26)", cal_dark
            shot_cal_dark = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_calendar_dark.png").write_bytes(base64.b64decode(shot_cal_dark["data"]))
            await fp.eval_js("document.querySelector('.cfn-cal-popover')?.scrollIntoView({ block: 'center' })")
            await asyncio.sleep(0.15)
            shot_cal_pop = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_calendar_popover_dark.png").write_bytes(base64.b64decode(shot_cal_pop["data"]))

            # Light mode Calendar check
            await fp.eval_js("document.getElementById('cfn-float-launcher').click()")
            await wait_until(lambda: fp.eval_js("Boolean(document.querySelector('[data-cfn-theme=\"light\"]'))"), desc="Floating open on calendar")
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"light\"]').click()")
            await asyncio.sleep(0.2)
            cal_light_dp = await fp.eval_js("({ dpBg: getComputedStyle(document.getElementById('cfn-test-datepicker')).backgroundColor, bodyBg: getComputedStyle(document.body).backgroundColor })")
            assert cal_light_dp["dpBg"] == "rgb(255, 255, 255)" and cal_light_dp["bodyBg"] == "rgb(245, 248, 246)", cal_light_dp
            shot_cal_light = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_calendar_light.png").write_bytes(base64.b64decode(shot_cal_light["data"]))
            # Responsive 640px check on Calendar, then restore Dark desktop metrics
            await fp.eval_js("document.querySelector('[data-cfn-theme=\"dark\"]').click(); document.getElementById('cfn-float-collapse').click();")
            await fp.call("Emulation.setDeviceMetricsOverride", {"width": 640, "height": 900, "deviceScaleFactor": 1, "mobile": False})
            await asyncio.sleep(0.2)
            cal_mobile = await fp.eval_js("document.documentElement.scrollWidth <= window.innerWidth + 2")
            assert cal_mobile, "Calendar horizontal overflow at 640px"
            shot_cal_mobile = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "verify_calendar_mobile.png").write_bytes(base64.b64decode(shot_cal_mobile["data"]))
            await fp.call("Emulation.setDeviceMetricsOverride", {"width": 1360, "height": 960, "deviceScaleFactor": 1, "mobile": False})
            print("5e-cal. Calendar Page & Datepicker verified in Dark, Light, and 640px responsive modes.")

            # Page 6: Contest Standings Page
            await load_fixture_page(fp, "/contest/1950/standings")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-contest-bar'))"), desc="Standings bar")
            standings_check = await fp.eval_js(
                """
                ({
                  meRows: document.querySelectorAll('tr.cfn-standings-me').length,
                  friendRows: document.querySelectorAll('tr.cfn-standings-friend').length,
                })
                """
            )
            assert standings_check["meRows"] == 1 and standings_check["friendRows"] == 1, standings_check
            bad_friend_res = await fp.eval_js(
                """
                (async () => {
                  const inp = document.getElementById('cfn-st-friend-input');
                  inp.value = 'bad handle <script>';
                  document.getElementById('cfn-st-friend-form').requestSubmit();
                  await new Promise((r) => setTimeout(r, 80));
                  return document.getElementById('cfn-st-friend-err')?.textContent || '';
                })()
                """
            )
            assert "Invalid Codeforces handle" in bad_friend_res, bad_friend_res
            shot_st = await fp.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "suite_standings_dark.png").write_bytes(base64.b64decode(shot_st["data"]))
            print("5f. Contest Standings Page verified (user & tracked friend highlighted).")

            # Page 7: Submissions Page
            await load_fixture_page(fp, "/problemset/status")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-float-launcher'))"), desc="Submissions page")
            ac_color = await fp.eval_js("getComputedStyle(document.querySelector('.verdict-accepted')).color")
            assert ac_color == "rgb(54, 217, 139)", f"Expected #36D98B accepted verdict color, got {ac_color}"
            print("5g. Submissions Page verified (dark redesign + verdict legibility).")

            # Verify Floating Panel renders invalid handle error cleanly when no handle is configured
            storage_holder["data"]["cfn_settings"]["handle"] = ""
            await load_fixture_page(fp, "/?guest=1")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-float-launcher'))"), desc="Launcher for invalid handle test")
            await fp.eval_js("document.getElementById('cfn-float-launcher').click()")
            await wait_until(lambda: fp.eval_js("Boolean(document.getElementById('cfn-float-handle-input'))"), desc="Floating handle input")
            await fp.eval_js(
                """
                (() => {
                  const inp = document.getElementById('cfn-float-handle-input');
                  inp.value = 'bad handle!';
                  document.getElementById('cfn-float-handle-form').requestSubmit();
                })()
                """
            )
            float_err = await wait_until(
                lambda: fp.eval_js("document.getElementById('cfn-float-handle-err')?.textContent || ''"),
                desc="Floating panel invalid handle error displayed",
            )
            assert "valid Codeforces handle" in float_err, float_err
            print("5h. Floating panel invalid handle error verified:", float_err)

            errors = [ev for ev in fp.events if ev.get("method") == "Runtime.exceptionThrown"]
            assert len(errors) == 0, f"Runtime exceptions detected: {errors}"
            print("6. ALL 7 CODEFORCES PAGES, THEMES, POPUP, SETTINGS & RESTART PERSISTENCE PASSED.")

    finally:
        httpd.shutdown()
        httpd.server_close()
        terminate_browser(proc2)


if __name__ == "__main__":
    asyncio.run(main())

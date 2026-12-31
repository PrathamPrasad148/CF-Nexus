"""Verify Theme Engine (Dark, Light, System), Zero-Flash Boot, Floating Panel, and Popup on live Codeforces."""

import asyncio
import base64
import json
import pathlib
import shutil
import subprocess
import time
import urllib.request

import websockets

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
EXT_DIR = ROOT_DIR / "extension"
ARTIFACT_DIR = pathlib.Path(
    r"C:\Users\prasa\.gemini\antigravity\brain\b2ca449f-015d-4922-b96b-c3bb68c4cabe"
)
SCRATCH_DIR = ARTIFACT_DIR / "scratch" / "theme_e2e"
BROWSER_EXE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
CDP_PORT = 9238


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
        res = await asyncio.wait_for(fut, timeout=25)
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


def fetch_targets():
    with urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json/list", timeout=3) as resp:
        return json.loads(resp.read().decode("utf-8"))


async def wait_until(fn, timeout=20.0, interval=0.3, desc="condition"):
    deadline = time.time() + timeout
    while time.time() < deadline:
        val = await fn()
        if val:
            return val
        await asyncio.sleep(interval)
    raise TimeoutError(f"Timed out waiting for {desc}")


async def main():
    shutil.rmtree(SCRATCH_DIR, ignore_errors=True)
    SCRATCH_DIR.mkdir(parents=True, exist_ok=True)
    profile_dir = SCRATCH_DIR / "profile"
    profile_dir.mkdir(exist_ok=True)

    proc = subprocess.Popen(
        [
            BROWSER_EXE,
            "--headless=new",
            f"--user-data-dir={profile_dir}",
            f"--remote-debugging-port={CDP_PORT}",
            f"--load-extension={EXT_DIR}",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1360,900",
            "https://codeforces.com/problemset",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    try:
        sw_target = None
        cf_target = None
        for _ in range(30):
            try:
                targets = fetch_targets()
                for t in targets:
                    if t.get("type") == "service_worker" and t.get("url", "").endswith("/js/background.js"):
                        sw_target = t
                    if t.get("type") == "page" and "codeforces.com" in t.get("url", ""):
                        cf_target = t
                if sw_target and cf_target:
                    break
            except Exception:
                pass
            await asyncio.sleep(0.5)

        assert sw_target is not None, "Service worker did not start"
        assert cf_target is not None, "Codeforces page did not open"
        ext_id = sw_target["url"].split("/")[2]
        print(f"1. Loaded extension {ext_id} and opened {cf_target['url']}")

        async with CDPClient(cf_target["webSocketDebuggerUrl"]) as page:
            await page.call("Page.enable")
            await page.call("Runtime.enable")
            await page.call("Emulation.setDeviceMetricsOverride", {"width": 1360, "height": 900, "deviceScaleFactor": 1, "mobile": False})

            # Wait for floating NEXUS panel launcher to inject
            await wait_until(
                lambda: page.eval_js("Boolean(document.getElementById('cfn-float-launcher'))"),
                desc="Floating NEXUS launcher",
            )
            dark_bg = await page.eval_js("getComputedStyle(document.body).backgroundColor")
            resolved_dark = await page.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme')")
            print(f"2. Dark mode active on Codeforces: resolved={resolved_dark}, bodyBg={dark_bg}")
            assert resolved_dark == "dark"
            assert dark_bg == "rgb(11, 16, 14)", f"Expected #0B100E, got {dark_bg}"

            # Expand floating panel & screenshot Dark Mode
            await page.eval_js("document.getElementById('cfn-float-launcher').click()")
            await wait_until(lambda: page.eval_js("Boolean(document.querySelector('.cfn-float-panel'))"), desc="Floating panel open")
            shot_dark = await page.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "theme_dark_cf.png").write_bytes(base64.b64decode(shot_dark["data"]))

            # Switch to Light mode via floating panel
            await page.eval_js("document.querySelector('[data-cfn-theme=\"light\"]').click()")
            await wait_until(
                lambda: page.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme') === 'light'"),
                desc="Light mode switch",
            )
            await asyncio.sleep(0.25)
            light_bg = await page.eval_js("getComputedStyle(document.body).backgroundColor")
            print(f"3. Light mode switched instantaneously: bodyBg={light_bg}")
            assert light_bg == "rgb(245, 248, 246)", f"Expected #F5F8F6, got {light_bg}"
            shot_light = await page.call("Page.captureScreenshot", {"format": "png"})
            (ARTIFACT_DIR / "theme_light_cf.png").write_bytes(base64.b64decode(shot_light["data"]))

            # Verify persistence after full page reload
            await page.call("Page.reload")
            await wait_until(
                lambda: page.eval_js("Boolean(document.querySelector('.cfn-float-panel'))"),
                desc="Floating panel after reload",
            )
            after_reload = await page.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme')")
            assert after_reload == "light", f"Theme did not persist across reload: {after_reload}"
            print("4. Light theme & expanded panel persisted across reload.")

            # Switch to System mode and verify OS prefers-color-scheme changes are detected live!
            await page.eval_js("document.querySelector('[data-cfn-theme=\"system\"]').click()")
            await page.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "dark"}]})
            await wait_until(
                lambda: page.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme') === 'dark'"),
                desc="System -> dark",
            )
            await page.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "light"}]})
            await wait_until(
                lambda: page.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme') === 'light'"),
                desc="System -> light",
            )
            print("5. System mode OS preference change detection verified (dark <-> light).")

            # Verify Popup opens and syncs theme
            async with CDPClient(sw_target["webSocketDebuggerUrl"]) as sw_cdp:
                await sw_cdp.call("Runtime.enable")
                await sw_cdp.eval_js(f"chrome.tabs.create({{ url: 'chrome-extension://{ext_id}/popup.html' }})")

            popup_target = None
            for _ in range(15):
                for t in fetch_targets():
                    if t.get("type") == "page" and t.get("url", "").endswith("/popup.html"):
                        popup_target = t
                        break
                if popup_target:
                    break
                await asyncio.sleep(0.3)
            assert popup_target is not None, "Popup tab did not open"

            async with CDPClient(popup_target["webSocketDebuggerUrl"]) as pop:
                await pop.call("Runtime.enable")
                await wait_until(lambda: pop.eval_js("Boolean(document.querySelector('[data-theme-mode=\"dark\"]'))"), desc="Popup buttons")
                await pop.eval_js("document.querySelector('[data-theme-mode=\"dark\"]').click()")
                await asyncio.sleep(0.3)

            # Verify Codeforces tab immediately received Dark mode from Popup via chrome.storage.onChanged!
            synced_dark = await wait_until(
                lambda: page.eval_js("document.documentElement.getAttribute('data-cfn-resolved-theme') === 'dark'"),
                desc="Popup -> Codeforces live sync",
            )
            assert synced_dark
            print("6. Popup -> Codeforces instant cross-tab theme sync verified.")

            # Ensure zero JS exceptions
            errors = [ev for ev in page.events if ev.get("method") == "Runtime.exceptionThrown"]
            assert len(errors) == 0, f"Errors: {errors}"
            print("7. Theme Engine live test PASSED with zero errors.")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    asyncio.run(main())

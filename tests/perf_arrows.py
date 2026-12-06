"""tests/perf_arrows.py — замер производительности «Стрелки 2.0» (этап 21b).
На уровне 60 (34×48 / макс. сетка) при 390×844 и 1280×800 с CDP Emulation.setCPUThrottlingRate {rate: 4}
измеряет интервалы requestAnimationFrame (медиана FPS и p95 кадра в мс) во время:
  - drag: перетаскивание поля
  - zoom: масштабирование колесом
  - fly10: полёт 10 линий подряд
А также считает перерисовки canvas за 2 с в покое (idle_draws).
Падает (exit 1), если медиана < 40 fps при throttle 4×.
"""
import os
import statistics
import sys
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from browser_reconnect import CHROMIUM

BASE = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090/games").rstrip("/")
MIN_MEDIAN_FPS = float(os.environ.get("ARROWS_MIN_FPS", "40"))


def stats_from_dts(dts):
    if not dts:
        return {"frames": 0, "med_ms": 999.0, "med_fps": 0.0, "p95_ms": 999.0}
    s = sorted(dts)
    med_ms = statistics.median(s)
    idx95 = min(len(s) - 1, max(0, int(len(s) * 0.95)))
    p95_ms = s[idx95]
    med_fps = 1000.0 / med_ms if med_ms > 0 else 0.0
    return {
        "frames": len(s),
        "med_ms": round(med_ms, 2),
        "med_fps": round(med_fps, 1),
        "p95_ms": round(p95_ms, 2),
    }


BENCH_JS = """async ({ mode, vw, vh }) => {
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  let draws = 0;
  const origSetTransform = ctx.setTransform.bind(ctx);
  ctx.setTransform = function(...args) {
    draws++;
    return origSetTransform(...args);
  };

  try {
    if (mode === 'idle') {
      draws = 0;
      await new Promise(r => setTimeout(r, 2000));
      return { draws };
    }

    const dts = [];
    if (mode === 'drag') {
      const cx = vw * 0.5, cy = vh * 0.5;
      cv.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, clientX: cx, clientY: cy, bubbles: true }));
      cv.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: cx + 14, clientY: cy + 14, bubbles: true }));
      draws = 0;
      await new Promise((resolve) => {
        let step = 0, prev = 0;
        function tick(now) {
          if (prev > 0) dts.push(now - prev);
          prev = now;
          step++;
          if (step > 75) {
            cv.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: cx, clientY: cy, bubbles: true }));
            resolve();
            return;
          }
          const nx = cx + Math.cos(step * 0.16) * 85;
          const ny = cy + Math.sin(step * 0.16) * 85;
          cv.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: nx, clientY: ny, bubbles: true }));
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      return { dts, draws };
    }

    if (mode === 'zoom') {
      const cx = vw * 0.5, cy = vh * 0.5;
      draws = 0;
      await new Promise((resolve) => {
        let step = 0, prev = 0;
        function tick(now) {
          if (prev > 0) dts.push(now - prev);
          prev = now;
          step++;
          if (step > 75) {
            resolve();
            return;
          }
          const dy = Math.cos(step * 0.15) * 42;
          cv.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      return { dts, draws };
    }

    if (mode === 'fly10') {
      draws = 0;
      let launched = 0;
      let lastLaunch = -999;
      await new Promise((resolve) => {
        let prev = 0;
        const start = performance.now();
        function tick(now) {
          if (prev > 0) dts.push(now - prev);
          prev = now;
          if (launched < 10 && now - lastLaunch >= 75) {
            const free = window.__arrows.free();
            if (free.length > 0) {
              window.__arrows.tapSnake(free[0]);
              launched++;
              lastLaunch = now;
            }
          }
          const anyFlying = window.__arrows.G.snakes.some(s => s.st === 'fly') || window.__arrows.G.particles.length > 0;
          if ((launched >= 10 && !anyFlying) || now - start > 4500) {
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      return { dts, draws, launched };
    }
  } finally {
    ctx.setTransform = origSetTransform;
  }
}"""


def main():
    bad = []
    with sync_playwright() as p:
        launch_kwargs = {"headless": True, "args": ["--no-sandbox"]}
        if CHROMIUM:
            launch_kwargs["executable_path"] = CHROMIUM
        b = p.chromium.launch(**launch_kwargs)

        for vw, vh, mob in ((390, 844, True), (1280, 800, False)):
            ctx = b.new_context(viewport={"width": vw, "height": vh}, is_mobile=mob, has_touch=mob, device_scale_factor=2)
            ctx.add_init_script("try{localStorage.setItem('jg_lang','ru')}catch(e){}")
            pg = ctx.new_page()
            pg.goto(f"{BASE}/arrows?debug=1", wait_until="load")
            pg.wait_for_function("document.getElementById('bPlay').textContent.length > 0", timeout=10000)

            pg.evaluate("__arrows.open(60)")
            pg.wait_for_timeout(1200)
            dims = pg.evaluate("({cols: __arrows.G.cols, rows: __arrows.G.rows, total: __arrows.G.total})")

            idle_res = pg.evaluate(BENCH_JS, {"mode": "idle", "vw": vw, "vh": vh})

            cdp = ctx.new_cdp_session(pg)
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})

            results = {}
            for mode in ("drag", "zoom", "fly10"):
                pg.evaluate("__arrows.open(60)")
                pg.wait_for_timeout(1100)
                raw = pg.evaluate(BENCH_JS, {"mode": mode, "vw": vw, "vh": vh})
                st = stats_from_dts(raw["dts"][2:])  # пропускаем первые 2 кадра прогрева
                st["draws"] = raw["draws"]
                results[mode] = st
                if st["med_fps"] < MIN_MEDIAN_FPS:
                    bad.append(f"{vw}x{vh} {mode}: median {st['med_fps']} fps < {MIN_MEDIAN_FPS} fps")

            cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})
            print(
                f"[{vw}x{vh} lv60 {dims['cols']}x{dims['rows']} ({dims['total']} snakes)] "
                f"idle_2s_draws={idle_res['draws']} | "
                + " | ".join(
                    f"{m}: med={results[m]['med_fps']}fps ({results[m]['med_ms']}ms) p95={results[m]['p95_ms']}ms draws={results[m]['draws']}/{results[m]['frames']+2}"
                    for m in ("drag", "zoom", "fly10")
                ),
                flush=True,
            )
            ctx.close()
        b.close()

    if bad:
        print("FAIL perf_arrows:\n  " + "\n  ".join(bad))
        return 1
    print("OK perf_arrows")
    return 0


if __name__ == "__main__":
    sys.exit(main())

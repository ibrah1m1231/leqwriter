# Animation performance: what was choppy and what changed

Measured December 2026: the same script ran on the previous version (git `90186a7`) and the current one.
Setup: 375×812 mobile viewport, home page → 3 s idle → 2 s scripted scroll → three route changes.

## Results

| Metric | Before | After |
| --- | --- | --- |
| Continuously running (infinite) animations on the home page | 3 (full-screen blurred blobs, `transform` every frame) | 1 (8 px "resume" dot, compositor-only) |
| Elements with `transform-style: preserve-3d` | 20 (every question card) | 0 |
| Elements with permanent `will-change` | 5 | 1 |
| Worst frame while scrolling | 9.4 ms | 3.9 ms |
| Worst frame during route changes | 19.6 ms | 11.1 ms |
| Time from route change to first painted frame | 61.6 / 14.5 / 23.9 ms | 17.7 / 6.0 / 19.4 ms |
| Long animation frames (>50 ms) during the run | 1 (60 ms) | 0 |

The test machine has a fast CPU and a 360 Hz display, so both versions held frame rate. The in-app browser can't throttle the CPU.
The structural numbers in the first three rows are what matter on a phone or Chromebook. Each always-running blurred layer and each 3D card layer has to be re-rastered or re-composited every frame. On a budget GPU that work is what produced visible stutter.

## Causes and fixes

1. **Three full-viewport blurred "blob" layers animating forever.**
   - Before: they forced the compositor to repaint the whole background every frame, under all content.
   - After: a static gradient backdrop.
2. **3D tilt cards.**
   - Before: `preserve-3d` plus `translateZ` on 20 cards created dozens of layers, and hover added box-shadow repaints.
   - After: tilt is flat, max 4°, `will-change` is set only while hovering, and the shadow transitions are gone.
3. **Layout-triggering animations.**
   - Before: tab and segment "ink" animated `left`/`top`, and the progress bar animated `width`.
   - After: both animate `transform` only (`translate3d` / `scaleX`).
4. **Paint-heavy effects.**
   - Before: `backdrop-filter: blur` on modal overlays, an infinite `background-position` gradient on the primary button, and a `box-shadow` pulse.
   - After: opaque overlay, static gradient, and a transform/opacity pulse on a pseudo-element.
5. **`transition: all`** everywhere is replaced with the specific properties.
6. **Route changes.**
   - Before: a forced reflow, 600 ms entrances, and uncapped stagger (up to 20 s across 500 history cards).
   - After: WAAPI entrance of 240 ms on the first 4 children, stagger capped at 8 items / 30–40 ms.
7. **Durations** are now 150–300 ms (score ring 1 s).
8. **`prefers-reduced-motion`** turns off entrances, stagger, confetti and smooth scroll.

## Re-running the measurement

Open the app at a mobile viewport. In DevTools, set Performance → CPU 4× slowdown for a realistic phone, then record a scroll and a route change.
Check "Frames" for dropped frames and "Layers" for the layer count.

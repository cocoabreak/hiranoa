import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { startPlainRenderObservation, takePlainRenderObservation } from "./fixture-render.mjs";
import { validatePerformanceFixtures } from "./fixtures.mjs";
import { calculatePlainRenderTimings } from "./measure.mjs";
import { runFixtureTimingSuite } from "./timing-suite.mjs";

const marks = { requestedAt: 1000, dispatchAt: 1370, tabAt: 1412, domAt: 1467, confirmedAt: 1491 };
const expected = {
  requestToDispatchMs: 370,
  dispatchToTabMs: 42,
  tabToDomMs: 55,
  domToConfirmMs: 24,
};

test("separates launch, delivery, DOM and confirmation without leaking absolute timestamps", () => {
  assert.deepEqual(calculatePlainRenderTimings(marks, 491.3), expected);
  assert.equal(calculatePlainRenderTimings({ ...marks, tabAt: marks.domAt }, 491).tabToDomMs, 0);
  for (const key of Object.keys(marks)) {
    for (const bad of [null, undefined, NaN, -1, 0, 4.5, "1234", Infinity]) {
      assert.throws(() => calculatePlainRenderTimings({ ...marks, [key]: bad }, 491), {
        code: "PLAIN_RENDER_INVALID_MILESTONE",
      });
    }
  }
  for (const change of [
    { dispatchAt: 998 },
    { dispatchAt: 1413 },
    { domAt: 1411 },
    { domAt: 1492 },
  ]) {
    assert.throws(() => calculatePlainRenderTimings({ ...marks, ...change }, 491), {
      code: "PLAIN_RENDER_OUT_OF_ORDER",
    });
  }
  assert.throws(() => calculatePlainRenderTimings(marks, 470), {
    code: "PLAIN_RENDER_CLOCK_MISMATCH",
  });
});

test("reports the failed clock check without exposing the timestamps", async () => {
  const cases = [
    [{ ...marks, tabAt: undefined }, "PLAIN_RENDER_INVALID_MILESTONE"],
    [{ ...marks, dispatchAt: marks.domAt }, "PLAIN_RENDER_OUT_OF_ORDER"],
    [{ ...marks, confirmedAt: 1700000000000 }, "PLAIN_RENDER_CLOCK_MISMATCH"],
  ];
  let index = 0;
  const report = await runFixtureTimingSuite({
    fixtureId: "plain-v1",
    plainPhases: true,
    trialCount: cases.length,
    measureTrial: async () => calculatePlainRenderTimings(cases[index++][0], 491),
  });
  assert.deepEqual(
    report.trials.map((t) => t.reason),
    cases.map(([, code]) => code)
  );
  assert.doesNotMatch(JSON.stringify(report), /1700000000000/);
  assert.ok(report.timings.every((t) => t.status === "failed" && !("medianMs" in t)));
});

test("records the correct tab and complete fixture once, then removes the observer", async (t) => {
  const [plain, rich] = validatePerformanceFixtures();
  const { window } = new JSDOM("<body></body>", { runScripts: "outside-only" });
  t.after(() => window.close());
  const driver = { evaluate: async (expression) => window.eval(expression) };
  const body = window.document.body;
  let now = 100;
  window.Date.now = () => now;
  await assert.rejects(startPlainRenderObservation(driver, { ...plain }), /validation/);
  await assert.rejects(startPlainRenderObservation(driver, rich), /requires plain/);
  await startPlainRenderObservation(driver, plain);
  body.innerHTML =
    '<div data-tab-id="one" class="bg-background"><span data-tab-drag-handle>other.md</span></div><article class="markdown-body">perf-plain-marker-v1<table></table><blockquote></blockquote></article>';
  await Promise.resolve();
  now = 150;
  body.querySelector("span").firstChild.data = plain.fileName;
  await Promise.resolve();
  now = 160;
  body.querySelector("article").insertAdjacentHTML("beforeend", "<a>Local reference</a>");
  await Promise.resolve();
  now = 180;
  body.querySelector("article").append("more");
  await Promise.resolve();
  const observed = await takePlainRenderObservation(driver);
  assert.equal(observed.tabAt, 150);
  assert.equal(observed.domAt, 160);
  assert.equal(await takePlainRenderObservation(driver), null);
  body.replaceChildren();
  await startPlainRenderObservation(driver, plain);
  const pending = await takePlainRenderObservation(driver);
  assert.equal(pending.domAt, undefined);
  assert.equal(await takePlainRenderObservation(driver), null);
});

test("diagnostic trials are opt-in, separate, and require all five milestones", async () => {
  const options = { fixtureId: "plain-v1", plainPhases: true, trialCount: 2 };
  const trial = async ({ fixtureId, plainPhases }) => {
    assert.equal(plainPhases, true);
    return {
      fixtureId,
      fixtureRendered: true,
      repeatFixtureRendered: true,
      timings: { firstRenderMs: 491.3, ...expected },
    };
  };
  const success = await runFixtureTimingSuite({ ...options, measureTrial: trial });
  assert.deepEqual(
    success.timings.map((t) => [t.scenario, t.medianMs]),
    [
      ["plain-request-to-dispatch", 370],
      ["plain-dispatch-to-tab", 42],
      ["plain-tab-to-dom", 55],
      ["plain-dom-to-confirm", 24],
      ["plain-diagnostic-total", 491.3],
    ]
  );
  await assert.rejects(
    runFixtureTimingSuite({ ...options, fixtureId: "rich-v1", measureTrial: trial }),
    /require plain/
  );
  let count = 0;
  const failure = await runFixtureTimingSuite({
    ...options,
    measureTrial: async (input) => {
      const result = await trial(input);
      if (++count === 2) delete result.timings.tabToDomMs;
      return result;
    },
  });
  assert.deepEqual(
    failure.trials.map((t) => t.status),
    ["measured", "failed"]
  );
  assert.ok(failure.timings.every((t) => t.status === "failed" && !("medianMs" in t)));
});

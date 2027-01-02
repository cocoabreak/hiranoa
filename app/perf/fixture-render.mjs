import { assertValidatedPerformanceFixture } from "./fixtures.mjs";

const COMPLETION_EXPRESSIONS = {
  "plain-v1": `(() => {
    const viewer = document.querySelector(".markdown-body");
    if (!viewer || !viewer.textContent.includes("perf-plain-marker-v1")) return false;
    return viewer.querySelector("table") !== null &&
      viewer.querySelector("blockquote") !== null &&
      Array.from(viewer.querySelectorAll("a")).some((link) =>
        link.textContent.includes("Local reference"));
  })()`,
  "rich-v1": `(() => {
    const viewer = document.querySelector(".markdown-body");
    if (!viewer || !viewer.textContent.includes("perf-rich-marker-v1")) return false;
    const highlighted = Array.from(viewer.querySelectorAll("pre.shiki"));
    const hasJavaScript = highlighted.some((block) =>
      block.textContent.includes("perf-shiki-javascript-marker-v1"));
    const hasRust = highlighted.some((block) =>
      block.textContent.includes("perf-shiki-rust-marker-v1"));
    const katex = viewer.querySelector(".katex");
    const mermaid = viewer.querySelector(".mermaid-rendered svg");
    return hasJavaScript && hasRust &&
      katex?.textContent.includes("perf-katex-marker-v1") === true &&
      mermaid?.textContent.includes("perf-mermaid-marker-v1") === true &&
      viewer.querySelector(".mermaid-pending") === null;
  })()`,
};

const REPLACEMENT_STATE = "__hiranoaPerformanceFixtureReplacement";

export function fixtureCompletionExpression(fixture) {
  assertValidatedPerformanceFixture(fixture);
  const expression = COMPLETION_EXPRESSIONS[fixture.id];
  if (!expression) throw new Error(`unsupported performance fixture: ${fixture.id}`);
  return expression;
}

export function newActiveTabExpression(previousTabId, expectedTitle) {
  return `(() => {
      const active = document.querySelector("[data-tab-id].bg-background");
      const title = active?.querySelector("[data-tab-drag-handle]")?.textContent.trim();
      return active?.dataset.tabId !== ${JSON.stringify(previousTabId)} &&
        title === ${JSON.stringify(expectedTitle)};
    })()`;
}

// The session starts without a tab. Observe only the first plain document, before
// the sender starts, so polling latency and animation frames stay outside the DOM milestone.
const PLAIN_OBSERVATION = "__hiranoaPerformancePlainRender";

export async function startPlainRenderObservation(driver, fixture) {
  const complete = fixtureCompletionExpression(fixture);
  if (fixture.id !== "plain-v1") throw new Error("plain render observation requires plain-v1");
  const active = newActiveTabExpression(null, fixture.fileName);
  await driver.evaluate(`(() => {
    const key = ${JSON.stringify(PLAIN_OBSERVATION)};
    globalThis[key]?.observer.disconnect();
    const marks = {};
    const observer = new MutationObserver(() => {
      if (!${active}) return;
      marks.tabAt ??= Date.now();
      if (!${complete}) return;
      marks.domAt = Date.now();
      observer.disconnect();
    });
    globalThis[key] = { observer, marks };
    observer.observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ["class", "data-tab-id", "data-tab-drag-handle"]
    });
    return true;
  })()`);
}

export async function takePlainRenderObservation(driver) {
  return driver.evaluate(`(() => {
    const key = ${JSON.stringify(PLAIN_OBSERVATION)};
    const observation = globalThis[key];
    observation?.observer.disconnect();
    delete globalThis[key];
    return observation?.marks ?? null;
  })()`);
}

export async function waitForPerformanceFixture(driver, fixture, { timeoutMs = 30_000 } = {}) {
  const completionExpression = fixtureCompletionExpression(fixture);
  try {
    if (fixture.id === "rich-v1") {
      await driver.waitFor(
        `document.querySelector(".markdown-body")?.textContent.includes(${JSON.stringify(fixture.markers[0])}) === true`,
        { timeoutMs }
      );
      await driver.evaluate(`(() => {
        const pending = document.querySelector(".markdown-body .mermaid-pending");
        pending?.scrollIntoView({ block: "center" });
        return pending !== null;
      })()`);
    }
    await driver.waitFor(completionExpression, { timeoutMs });
  } catch (error) {
    const state = await driver.evaluate(`(() => {
      const viewer = document.querySelector(".markdown-body");
      return {
        viewerPresent: viewer !== null,
        fixtureMarkerPresent: viewer?.textContent.includes(${JSON.stringify(fixture.markers[0])}) === true,
        shikiCount: viewer?.querySelectorAll("pre.shiki").length ?? 0,
        katexCount: viewer?.querySelectorAll(".katex").length ?? 0,
        katexMarkerPresent: Array.from(viewer?.querySelectorAll(".katex") ?? [])
          .some((node) => node.textContent.includes("perf-katex-marker-v1")),
        mermaidCount: viewer?.querySelectorAll(".mermaid-rendered svg").length ?? 0,
        mermaidMarkerPresent: Array.from(viewer?.querySelectorAll(".mermaid-rendered svg") ?? [])
          .some((node) => node.textContent.includes("perf-mermaid-marker-v1")),
        mermaidPending: viewer?.querySelectorAll(".mermaid-pending").length ?? 0
      };
    })()`);
    throw new Error(`performance fixture render timed out: ${JSON.stringify(state)}`, {
      cause: error,
    });
  }
}

export async function startFixtureReplacementObservation(driver, fixture) {
  assertValidatedPerformanceFixture(fixture);
  await driver.evaluate(`(() => {
    const marker = ${JSON.stringify(fixture.markers[0])};
    const viewer = document.querySelector(".markdown-body");
    if (!viewer?.textContent.includes(marker)) {
      throw new Error("performance fixture replacement started without the first render");
    }
    globalThis[${JSON.stringify(REPLACEMENT_STATE)}]?.observer.disconnect();
    const state = { removed: false };
    const observer = new MutationObserver((records) => {
      if (records.some((record) => Array.from(record.removedNodes)
        .some((node) => node.textContent?.includes(marker) === true))) {
        state.removed = true;
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    globalThis[${JSON.stringify(REPLACEMENT_STATE)}] = { observer, state };
    return true;
  })()`);
}

export async function waitForFixtureReplacement(driver, { timeoutMs = 30_000 } = {}) {
  try {
    await driver.waitFor(
      `globalThis[${JSON.stringify(REPLACEMENT_STATE)}]?.state.removed === true`,
      { timeoutMs }
    );
  } finally {
    await driver.evaluate(`(() => {
      const replacement = globalThis[${JSON.stringify(REPLACEMENT_STATE)}];
      replacement?.observer.disconnect();
      delete globalThis[${JSON.stringify(REPLACEMENT_STATE)}];
      return true;
    })()`);
  }
}

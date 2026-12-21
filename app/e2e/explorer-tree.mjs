import assert from "node:assert/strict";
import { pointer, press, setPanels } from "./focus-visibility.mjs";

const ALT = 1;
const SHIFT = 8;
const tree = "aside [role=tree]";
const item = (name) => `${tree} [role=treeitem][aria-label="${name}"]`;
const guide = item("guide");
const child = `${guide} [role=group] [role=treeitem][aria-label="index.md"]`;
const rootFile = item("directory-links.md");

export async function verifyExplorerTree(driver, archive) {
  await driver.evaluate("window.__e2e.resetSession()");
  const client = await driver.connect();
  const previous = await setPanels(driver, true, false);
  const ui = "(await import('/src/lib/stores/ui.svelte.ts')).uiStore";
  const previousTab = await driver.evaluate(`(async () => ${ui}.sidebarActiveTab)()`);
  const focused = (selector) =>
    driver.waitFor(`document.activeElement.matches('${selector}[tabindex="0"]')`);
  const expanded = () =>
    driver.waitFor(`document.querySelector('${guide}[aria-expanded=true]') &&
      document.querySelector('${child}[aria-level="2"][aria-posinset="1"][aria-setsize="1"]') &&
      !document.querySelector('${child}').hasAttribute("aria-expanded")`);
  const visit = `(async () => {
    const {historyStore: h} = await import('/src/lib/stores/history.svelte.ts');
    return {ids: h.entries.map(e => e.id), index: h.index, tabs: document.querySelectorAll('[data-tab-id]').length};
  })()`;
  try {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1420,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await driver.evaluate(
      `window.__e2e.openArchive(${JSON.stringify(archive.replaceAll("\\", "/"))})`
    );
    await driver.waitFor(`!!document.querySelector('${guide}[aria-expanded=false]')`);
    await pointer(driver, client, `${guide} > [data-tree-row]`, "click");
    await expanded();
    await focused(guide);
    await press(client, "ArrowLeft", 37);
    await focused(`${guide}[aria-expanded=false]`);
    await press(client, "End", 35);
    await focused(rootFile);
    await press(client, "Enter", 13);
    await driver.waitFor(
      `document.querySelector('.markdown-body h1')?.textContent === 'Directory links'`
    );
    await focused(rootFile);
    const before = await driver.evaluate(visit);

    await press(client, "Home", 36);
    await focused(item("empty"));
    await press(client, "ArrowDown", 40);
    await focused(guide);
    await press(client, "ArrowRight", 39);
    await expanded();
    await focused(guide);
    await press(client, "ArrowRight", 39);
    await focused(child);
    await press(client, "ArrowLeft", 37);
    await focused(guide);
    await press(client, "ArrowDown", 40);
    await focused(child);
    await press(client, "ArrowUp", 38);
    await focused(guide);
    await press(client, "ArrowDown", 40);
    await focused(child);
    assert.equal(
      await driver.evaluate(`document.querySelectorAll('${tree} [tabindex="0"]').length`),
      1
    );
    await press(client, "Tab", 9);
    await driver.waitFor("document.activeElement.matches('aside + [role=separator]')");
    await press(client, "Tab", 9, SHIFT);
    await focused(child);
    assert.deepEqual(await driver.evaluate(visit), before);

    await press(client, " ", 32, 0, "Space");
    await driver.waitFor(
      `document.querySelector('.markdown-body h1')?.textContent === 'Directory index'`
    );
    await focused(child);
    await press(client, "ArrowLeft", 37, ALT);
    await driver.waitFor(`document.activeElement.matches('.markdown-body') &&
      document.querySelector('.markdown-body h1')?.textContent === 'Directory links'`);
    await driver.evaluate(`document.querySelector('${child}').focus()`);
    await press(client, "Enter", 13, SHIFT);
    await driver.waitFor(`document.querySelectorAll('.viewer-pane').length === 2 &&
      document.querySelector('.pane-active .markdown-body h1')?.textContent === 'Directory index'`);
    await focused(child);
  } finally {
    try {
      await driver.evaluate("window.__e2e.resetSession()");
      await driver.evaluate(
        `(async () => ${ui}.setSidebarActiveTab(${JSON.stringify(previousTab)}))()`
      );
      await setPanels(driver, ...previous);
      await client.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      client.close();
    }
  }
}

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { clickPaletteCommand, pointer, press, setPanels } from "./focus-visibility.mjs";

const CTRL = 2,
  SHIFT = 8;
const pin = '[data-tab-id][aria-label="tab-a.md"] [data-tab-drag-handle] + button';
const handle =
  '.pane-active [data-tab-id][aria-label="tab-d.md"] [data-tab-drag-handle][aria-current=page]';
const activePane = ":is(.viewer-pane:only-child, .pane-active)";
const body = `document.querySelector('${activePane} .markdown-body')`;
const order = `[...document.querySelectorAll('.pane-active [data-tab-id]')].map(el => el.getAttribute('aria-label')).join(',')`;
const history = `(async () => {
  const {historyStore} = await import('/src/lib/stores/history.svelte.ts');
  return [...document.querySelectorAll('.viewer-pane')].map(pane => {
    const h = historyStore.forPane(pane.dataset.paneId);
    return {ids: h.entries.map(e => e.id), index: h.index};
  });
})()`;

async function chooseCommand(driver, client, id) {
  const palette = await clickPaletteCommand(driver, client, id);
  await driver.waitFor(
    `!document.querySelector('#picker-results') && document.activeElement.matches('${palette}')`
  );
}

// 移動元のボタンにフォーカスが残った状態でパレットを開いても、移動先を操作する。
async function commandAfterTransfer(driver, client, direction, expectedOrder, id) {
  const transfer = await driver.evaluate(
    `import('/src/lib/i18n/index.svelte.ts').then(({i18n}) => i18n.m.split.${direction})`
  );
  await pointer(driver, client, `.pane-active button[aria-label="${transfer}"]`, "click");
  await driver.waitFor(`${order} === '${expectedOrder}'`);
  await press(client, "p", 80, CTRL | SHIFT, "KeyP");
  await driver.waitFor("document.activeElement.matches('input[aria-controls=picker-results]')");
  await client.send("Input.insertText", { text: id });
  await driver.waitFor(`document.querySelector('.picker-result-detail')?.textContent === '${id}'`);
  await press(client, "Enter", 13);
  await driver.waitFor(`document.activeElement === ${body}`);
}

async function checkSwitch(driver, name, position, count, side) {
  const expected = await driver.evaluate(
    `import('/src/lib/i18n/index.svelte.ts').then(({i18n}) =>
      i18n.m.tabs.switched('${name}', ${position}, ${count}, ${side ? "i18n.m.split." + side : "undefined"}))`
  );
  await driver.waitFor(`${body}.querySelector('h1')?.textContent === '${name}' &&
    document.querySelector('${activePane} [data-tab-drag-handle][aria-current=page]')?.getAttribute('aria-label') === '${name}' &&
    document.querySelector('${activePane} [data-tab-status]')?.textContent === ${JSON.stringify(expected)}`);
}

export async function verifyTabReorder(driver, workDir) {
  await driver.evaluate("window.__e2e.resetSession()");
  const client = await driver.connect();
  const previous = await setPanels(driver, false, false);
  const checkOrder = async (letters) => {
    const expected = [...letters].map((letter) => `tab-${letter}.md`).join(",");
    await driver.waitFor(`${order} === '${expected}' && document.querySelector('${handle}') &&
      document.querySelector('.viewer-pane:last-child:not(.pane-active) .markdown-body h1')?.textContent === 'tab-d.md' &&
      document.querySelectorAll('.viewer-pane:last-child [data-tab-id]').length === 1`);
  };
  try {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1420,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (const letter of "abcd") {
      const name = `tab-${letter}.md`;
      const file = path.join(workDir, "fixtures", name);
      writeFileSync(file, `# ${name}\n\n` + "段落。\n\n".repeat(80));
      await driver.evaluate(
        `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
      );
      await driver.waitFor(
        `document.querySelector('.markdown-body h1')?.textContent === '${name}'`
      );
    }
    await driver.evaluate(`${body}.focus({preventScroll:true})`);
    await press(client, "Tab", 9, CTRL);
    await checkSwitch(driver, "tab-a.md", 1, 4);
    assert.ok(await driver.evaluate(`document.activeElement === ${body}`));
    await press(client, "Tab", 9, CTRL | SHIFT);
    await checkSwitch(driver, "tab-d.md", 4, 4);
    await press(client, "F6", 117);
    await driver.waitFor(`document.activeElement === ${body}.querySelector('h1')`);
    await press(client, "2", 50, CTRL, "Digit2");
    await checkSwitch(driver, "tab-b.md", 2, 4);
    assert.ok(await driver.evaluate(`document.activeElement === ${body}`));
    await press(client, "4", 52, CTRL, "Digit4");
    await checkSwitch(driver, "tab-d.md", 4, 4);
    await pointer(driver, client, pin, "click");
    await driver.waitFor(`!document.querySelector('${pin} + button')`);
    await press(client, "\\", 220, CTRL, "Backslash");
    await driver.waitFor("document.querySelectorAll('.markdown-body h1').length === 2");
    await driver.evaluate("document.querySelector('.markdown-body').focus({preventScroll:true})");
    await checkOrder("abcd");
    await driver.evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    );
    const before = await driver.evaluate(history);
    await driver.evaluate(`${body}.scrollTop = 500`);
    const top = await driver.evaluate(`${body}.scrollTop`);
    assert.ok(top > 0);

    await press(client, "PageUp", 33, CTRL | SHIFT);
    await checkOrder("abdc");
    await driver.waitFor(`document.activeElement === ${body} &&
      document.querySelector('[data-tab-status]')?.textContent.includes('tab-d.md')`);
    assert.equal(await driver.evaluate(`${body}.scrollTop`), top);

    await driver.evaluate(`document.querySelector('${handle}').focus()`);
    await press(client, "PageDown", 34, CTRL | SHIFT);
    await checkOrder("abcd");
    await driver.waitFor(`document.activeElement.matches('${handle}')`);
    await press(client, "PageDown", 34, CTRL | SHIFT);
    await checkOrder("abcd");

    await chooseCommand(driver, client, "tab.moveToStart");
    await checkOrder("adbc");
    await chooseCommand(driver, client, "tab.moveToEnd");
    await checkOrder("abcd");
    assert.deepEqual(await driver.evaluate(history), before);
    assert.equal(await driver.evaluate(`${body}.scrollTop`), top);

    await press(client, "f", 70, CTRL, "KeyF");
    await driver.waitFor("document.activeElement.matches('.find-panel input')");
    await press(client, "PageUp", 33, CTRL | SHIFT);
    await checkOrder("abcd");
    await press(client, "Escape", 27);
    await driver.waitFor("!document.querySelector('.find-panel')");

    await press(client, "PageUp", 33, CTRL | SHIFT);
    await checkOrder("abdc");
    await press(client, "4", 52, CTRL, "Digit4");
    await checkSwitch(driver, "tab-c.md", 4, 4, "left");

    await commandAfterTransfer(driver, client, "moveRight", "tab-d.md,tab-c.md", "tab.moveLeft");
    await driver.waitFor(`${order} === 'tab-c.md,tab-d.md' &&
      [...document.querySelectorAll('.viewer-pane:first-child [data-tab-id]')].map(t => t.getAttribute('aria-label')).join(',') === 'tab-a.md,tab-b.md,tab-d.md' &&
      document.querySelector('.viewer-pane:first-child:not(.pane-active) [aria-current=page]')?.textContent.trim() === 'tab-d.md' &&
      document.querySelector('.pane-active [data-tab-status]')?.textContent.includes('tab-c.md')`);
    await chooseCommand(driver, client, "tab.next");
    await checkSwitch(driver, "tab-d.md", 2, 2, "right");
    await chooseCommand(driver, client, "tab.prev");
    await checkSwitch(driver, "tab-c.md", 1, 2, "right");
    await commandAfterTransfer(
      driver,
      client,
      "moveLeft",
      "tab-a.md,tab-b.md,tab-d.md,tab-c.md",
      "tab.next"
    );
    await checkSwitch(driver, "tab-a.md", 1, 4, "left");
    await press(client, "4", 52, CTRL, "Digit4");
    await checkSwitch(driver, "tab-c.md", 4, 4, "left");
    await commandAfterTransfer(driver, client, "moveRight", "tab-d.md,tab-c.md", "tab.prev");
    await checkSwitch(driver, "tab-d.md", 1, 2, "right");
    assert.ok(
      await driver.evaluate(
        "document.querySelector('.viewer-pane:first-child:not(.pane-active) [aria-current=page]')?.textContent.trim() === 'tab-d.md'"
      )
    );
  } finally {
    try {
      // resetSession はピン留めタブを閉じないため、先に解除する。
      await driver.evaluate(
        `if (!document.querySelector('${pin} + button')) document.querySelector('${pin}')?.click()`
      );
      await driver.evaluate("window.__e2e.resetSession()");
      await setPanels(driver, ...previous);
      await client.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      client.close();
    }
  }
}

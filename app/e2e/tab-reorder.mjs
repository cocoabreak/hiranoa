import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { pointer, press, setPanels } from "./focus-visibility.mjs";

const CTRL = 2,
  SHIFT = 8;
const palette = 'nav.rail button[title$="(Ctrl+Shift+P)"]';
const pin = '[data-tab-id][aria-label="tab-a.md"] [data-tab-drag-handle] + button';
const handle =
  '.pane-active [data-tab-id][aria-label="tab-d.md"] [data-tab-drag-handle][aria-current=page]';
const body = "document.querySelector('.pane-active .markdown-body')";
const order = `[...document.querySelectorAll('.pane-active [data-tab-id]')].map(el => el.getAttribute('aria-label')).join(',')`;
const history = `(async () => {
  const {historyStore} = await import('/src/lib/stores/history.svelte.ts');
  return [...document.querySelectorAll('.viewer-pane')].map(pane => {
    const h = historyStore.forPane(pane.dataset.paneId);
    return {ids: h.entries.map(e => e.id), index: h.index};
  });
})()`;

async function chooseCommand(driver, client, id) {
  await pointer(driver, client, palette, "click");
  await driver.waitFor(`document.activeElement.matches('input[aria-controls=picker-results]') &&
    document.activeElement.value === ""`);

  // 絞り込みなしで、左レールからコマンドまでポインターだけで選べる。
  const option = await driver.evaluate(`(() => {
    const button = [...document.querySelectorAll('#picker-results .picker-result-detail')]
      .find(el => el.textContent === '${id}')?.closest('button');
    button?.scrollIntoView({block: 'center'});
    return button?.id;
  })()`);
  assert.ok(option, id);
  await pointer(driver, client, `#${option}`, "click");
  await driver.waitFor(
    `!document.querySelector('#picker-results') && document.activeElement.matches('${palette}')`
  );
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
      document.querySelector('[data-tab-reorder-status]')?.textContent.includes('tab-d.md')`);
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
    await driver.waitFor(`${body}.querySelector('h1')?.textContent === 'tab-c.md'`);

    // 別ペインへの移動ボタンには、移動元のフォーカスが残ることがある。
    // パレットの開閉時に移動先から操作対象が変わらないことを確認する。
    const transfer = await driver.evaluate(
      `import('/src/lib/i18n/index.svelte.ts').then(({i18n}) => i18n.m.split.moveRight)`
    );
    await pointer(driver, client, `.pane-active button[aria-label="${transfer}"]`, "click");
    await driver.waitFor(`${order} === 'tab-d.md,tab-c.md'`);
    await press(client, "p", 80, CTRL | SHIFT, "KeyP");
    await driver.waitFor("document.activeElement.matches('input[aria-controls=picker-results]')");
    await client.send("Input.insertText", { text: "tab.moveLeft" });
    await driver.waitFor(
      "document.querySelector('.picker-result-detail')?.textContent === 'tab.moveLeft'"
    );
    await press(client, "Enter", 13);
    await driver.waitFor(`${order} === 'tab-c.md,tab-d.md' &&
      [...document.querySelectorAll('.viewer-pane:first-child [data-tab-id]')].map(t => t.getAttribute('aria-label')).join(',') === 'tab-a.md,tab-b.md,tab-d.md' &&
      document.querySelector('.viewer-pane:first-child:not(.pane-active) [aria-current=page]')?.textContent.trim() === 'tab-d.md' &&
      document.activeElement === ${body} &&
      document.querySelector('.pane-active [data-tab-reorder-status]')?.textContent.includes('tab-c.md')`);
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

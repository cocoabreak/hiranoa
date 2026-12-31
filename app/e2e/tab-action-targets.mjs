import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pointer, press, setPanels } from "./focus-visibility.mjs";

export async function verifyTabActionTargets(driver, workDir) {
  const client = await driver.connect();
  const previous = await setPanels(driver, false, false);
  const west = "湖の観察記録・引き継ぎ用の長いファイル名・西岸.md";
  const row = `[data-tab-id][aria-label="${west}"]`;
  const title = row + " [data-tab-drag-handle]";
  const pin = title + " + button";
  const close = pin + " + button";
  const selected = 'document.querySelector("[data-tab-drag-handle][aria-current]")?.ariaLabel';
  const touch = (enabled) =>
    client.send("Emulation.setTouchEmulationEnabled", { enabled, maxTouchPoints: 1 });
  async function tap(x, y) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y, id: 1, radiusX: 4, radiusY: 4 }],
    });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // touchEnd 後に WebView2 が合成する click まで含めて判定する。
    await wait(400);
  }
  async function open(name) {
    const file = path.join(workDir, "fixtures", name);
    writeFileSync(file, `# ${name}\n\n` + "湖の記録。\n\n".repeat(80));
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
    await driver.waitFor(`document.querySelector('.markdown-body h1')?.textContent === '${name}'`);
  }
  const resize = (width) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 700,
      deviceScaleFactor: 1,
      mobile: false,
    });
  try {
    await driver.evaluate("window.__e2e.resetSession()");
    await resize(580);
    await open(west);
    await open("東岸.md");
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 270, y: 260 });
    const [name, p, x] =
      await driver.evaluate(`[...document.querySelectorAll('${row} button')].map(b=>{
      const r=b.getBoundingClientRect();
      return {left:r.left,right:r.right,y:r.top+r.height/2,width:r.width,height:r.height,opacity:getComputedStyle(b).opacity}
    })`);
    for (const b of [p, x]) assert.deepEqual([b.width, b.height, b.opacity], [24, 24, "1"]);
    assert.equal(p.left - name.right, 4);
    assert.equal(x.left - p.right, 4);
    await touch(true);
    for (const at of [name.right + 1, p.left - 1, p.right + 2, x.left - 1]) {
      await tap(at, p.y);
      assert.equal(await driver.evaluate(selected), "東岸.md");
      assert.ok(await driver.evaluate(`!!document.querySelector('${close}')`), String(at));
    }
    await tap(name.right - 1, p.y);
    await driver.waitFor(`${selected} === '${west}'`);
    await tap((p.left + p.right) / 2, p.y);
    await driver.waitFor(`document.querySelector('${pin}') && !document.querySelector('${close}')`);
    await touch(false);
    await driver.evaluate(`document.querySelector('${title}').focus()`);
    await press(client, "Tab", 9);
    await driver.waitFor(`document.activeElement.matches('${pin}:focus-visible')`);
    await press(client, " ", 32, 0, "Space");
    await driver.waitFor(
      `document.querySelector('${close}') && document.activeElement.matches('${pin}')`
    );
    await press(client, "Tab", 9);
    await driver.waitFor(`document.activeElement.matches('${close}:focus-visible')`);
    await press(client, "Tab", 9, 8);
    await press(client, "Enter", 13);
    await driver.waitFor(
      `document.activeElement.matches('${pin}') && !document.querySelector('${close}')`
    );
    await pointer(driver, client, pin, "click");
    await driver.waitFor(`!!document.querySelector('${close}')`);
    await pointer(driver, client, close, "click");
    await driver.waitFor(`!document.querySelector('${row}') && ${selected} === '東岸.md'`);

    // 長いタブを後方から先頭に移したときも、名前の末尾とピン全体を見せる。
    await open(west);
    await resize(620);
    await pointer(driver, client, '[data-tab-drag-handle][aria-label="東岸.md"]', "click");
    await driver.waitFor(`${selected} === '東岸.md'`);
    await pointer(driver, client, 'button[aria-label="左右に分割"]', "click");
    await driver.waitFor(
      `document.querySelectorAll('.viewer-pane').length===2 && document.querySelector('${row}').parentElement.clientWidth < 210`
    );
    await driver.evaluate(`document.querySelector('${title}').focus()`);
    await press(client, "Tab", 9);
    const visiblePin = `(()=>{
      const b=document.activeElement;
      if(!b.matches('${pin}:focus-visible')) return false;
      const tab=b.closest('[data-tab-id]');
      const bounds=tab.parentElement.getBoundingClientRect(),rect=b.getBoundingClientRect();
      const label=tab.querySelector('[data-tab-drag-handle]').getBoundingClientRect();
      return tab.getBoundingClientRect().width<=bounds.width && label.left>=bounds.left-1 &&
        label.right<=bounds.right && label.right>bounds.left &&
        tab.querySelector('.truncate[data-full]')?.textContent.endsWith('西岸.md') &&
        rect.left>=bounds.left && rect.right<=bounds.right;
    })()`;
    await driver.waitFor(visiblePin);
    await press(client, "Enter", 13);
    await driver.waitFor(`!document.querySelector('${close}') && ${visiblePin}`);
    assert.equal(await driver.evaluate(selected), "東岸.md");
    await press(client, " ", 32, 0, "Space");
    await driver.waitFor(`document.querySelector('${close}') && ${visiblePin}`);
    await pointer(driver, client, 'button[aria-label="分割を解除"]', "click");
    await driver.waitFor("document.querySelectorAll('.viewer-pane').length===1");
  } finally {
    try {
      await touch(false);
      await client.send("Emulation.clearDeviceMetricsOverride");
      await driver.evaluate(
        `if(!document.querySelector('${close}')) document.querySelector('${pin}')?.click()`
      );
      await driver.evaluate("window.__e2e.resetSession()");
      await setPanels(driver, ...previous);
    } finally {
      client.close();
    }
  }
}

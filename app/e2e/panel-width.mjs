import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { clickPaletteCommand, pointer, press, setPanels } from "./focus-visibility.mjs";

export async function verifyPanelWidths(driver, workDir) {
  const client = await driver.connect();
  const resize = (width) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 700,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const widths = (left, right) =>
    driver.evaluate(`(async()=>{
    const {settingsStore:s}=await import('/src/lib/stores/settings.svelte.ts');
    const before=[s.settings.sidebarWidth,s.settings.tocWidth];
    s.setSidebarWidth(${left});s.setTocWidth(${right});
    return before;
  })()`);
  const side = '[role="separator"][aria-label="サイドバーの幅を変更"]';
  const toc = '[role="separator"][aria-label="目次の幅を変更"]';
  const dialog = '[aria-labelledby="width-title"]';
  const ready = (selector, value, max, focused = false) =>
    driver.waitFor(`(()=>{
    const handle=document.querySelector('${selector}');
    if(!handle || handle.ariaValueNow!=="${value}" || handle.ariaValueMax!=="${max}")return false;
    const panel=handle.previousElementSibling?.matches("aside")?handle.previousElementSibling:handle.nextElementSibling;
    return panel?.offsetWidth===${value} && (!${focused}||document.activeElement===handle);
  })()`);
  const file = path.join(workDir, "fixtures", "panel-width.md");
  const first = path.join(workDir, "fixtures", "panel-start.md");
  writeFileSync(first, "# 出発前の確認");
  writeFileSync(file, "# 湖の記録\n\n## 桟橋\n\n観察を始めます。");
  const open = (path) =>
    driver.evaluate(`window.__e2e.openMarkdownFile(${JSON.stringify(path.replaceAll("\\", "/"))})`);
  const back = () =>
    driver.evaluate(`(() => {
    document.activeElement.dispatchEvent(new MouseEvent("mouseup", {bubbles:true, cancelable:true, button:3}));
    return window.__e2e.getState().activeTab?.path;
  })()`);
  const before = await widths(224, 208);
  const previous = await setPanels(driver, true, true, "toc");
  try {
    await driver.evaluate("window.__e2e.resetSession()");
    await open(first);
    await driver.waitFor("!!document.querySelector('.document-content h1')");
    await open(file);
    await driver.waitFor("!!document.querySelector('.document-content h2')");
    await resize(700);
    await ready(side, 224, 271);
    await pointer(driver, client, side, "click");
    for (let i = 0; i < 5; i++) await press(client, "ArrowRight", 39);
    await ready(side, 271, 271, true);
    await press(client, "ArrowLeft", 37);
    await ready(side, 261, 271, true);

    const palette = await clickPaletteCommand(driver, client, "panel.adjustWidths");
    await driver.waitFor(`document.querySelector('${dialog}')?.contains(document.activeElement)`);
    const larger = 'button[aria-label="サイドバー 広げる"]';
    await pointer(driver, client, larger, "click");
    await ready(side, 271, 271);
    assert.ok(
      await driver.evaluate(`document.activeElement.matches('${larger}[aria-disabled="true"]')`)
    );
    await pointer(driver, client, 'button[aria-label="サイドバー 既定に戻す"]', "click");
    await press(client, "Escape", 27);
    await driver.waitFor(`document.activeElement.matches('${palette}')`);
    await ready(side, 224, 271);
    await resize(1000);
    await ready(toc, 208, 387);
    await pointer(driver, client, toc, "click");
    await press(client, "End", 35);
    await ready(toc, 387, 387, true);
    await ready(side, 224, 224);
    await press(client, "ArrowRight", 39, 8);
    await ready(toc, 337, 387, true);

    // 押したまま上限が下がり、その後に境界が外れても仮の幅を残さない。
    await resize(1200);
    await ready(toc, 337, 480);
    const x = await driver.evaluate(
      `document.querySelector('${toc}').getBoundingClientRect().left + 2`
    );
    const mouse = (type, at, buttons) =>
      client.send("Input.dispatchMouseEvent", {
        type,
        x: at,
        y: 350,
        button: "left",
        buttons,
        clickCount: 1,
      });
    await mouse("mousePressed", x, 1);
    await mouse("mouseMoved", x - 91, 1);
    await ready(toc, 428, 480);
    await resize(1000);
    await ready(toc, 387, 387);
    await resize(999);
    await driver.waitFor(`!document.querySelector('${toc}')`);
    await mouse("mouseReleased", x - 91, 0);
    await resize(1000);
    await ready(toc, 337, 387);

    // 旧版で常設できない幅を保存していた場合も、境界を使わずに戻せる。
    await widths(224, 480);
    await driver.waitFor(`!document.querySelector('${toc}')`);
    await driver.evaluate(
      'window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {event:"menu-action",payload:"panel.adjustWidths"})'
    );
    await driver.waitFor(`document.querySelector('${dialog}')?.contains(document.activeElement)`);
    assert.ok((await back()).endsWith("panel-width.md"));
    await pointer(driver, client, 'button[aria-label="目次・注釈 既定に戻す"]', "click");
    await ready(toc, 208, 387);
    await press(client, "Escape", 27);
    await driver.waitFor(
      `!document.querySelector('${dialog}') && document.activeElement.matches('[data-app-menu]')`
    );
    assert.ok((await back()).endsWith("panel-start.md"));
  } finally {
    await widths(...before);
    await setPanels(driver, ...previous);
    await client.send("Emulation.clearDeviceMetricsOverride");
    client.close();
  }
}

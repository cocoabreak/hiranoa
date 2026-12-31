import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { clickPaletteCommand, pointer, press, setPanels } from "./focus-visibility.mjs";

export async function verifySplitPosition(driver, workDir) {
  const client = await driver.connect();
  const resize = (width) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 700,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const handle = '[role="separator"][aria-label="分割位置を変更"]';
  const dialog = '[aria-labelledby="split-position-title"]';
  const stored = () =>
    driver.evaluate(`(async()=>{
    const {workspaceStore:w}=await import('/src/lib/stores/workspace.svelte.ts');
    return w.splitRatio;
  })()`);
  const ready = (left, right, value) =>
    driver.waitFor(`(()=>{
    const [a,b]=document.querySelectorAll('.viewer-pane');
    const h=document.querySelector('${handle}');
    return h && Math.abs(a.getBoundingClientRect().width-${left})<0.1 &&
      Math.abs(b.getBoundingClientRect().width-${right})<0.1 && h.ariaValueNow==='${value}';
  })()`);
  const click = (selector) => pointer(driver, client, selector, "click");
  const setWidth = (width) =>
    driver.evaluate(`(async()=>{
    const {settingsStore:s}=await import('/src/lib/stores/settings.svelte.ts');
    const before=s.settings.sidebarWidth;
    s.setSidebarWidth(${width});
    return before;
  })()`);
  const file = path.join(workDir, "fixtures", "split-position.md");
  // 本文内に操作部と同名の属性があっても、狭幅からの復帰先にしない。
  writeFileSync(file, '# 湖の記録\n\n## 東岸\n\n<a data-split-control href="#東岸">見出しへ</a>');
  const previous = await setPanels(driver, true, true, "toc");
  const before = await setWidth(224);
  try {
    await driver.evaluate("window.__e2e.resetSession()");
    await resize(1200);
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
    await driver.waitFor("!!document.querySelector('.document-content h2')");
    await click('button[aria-label="左右に分割"]');
    await ready(458.5, 458.5, 50);
    await driver.waitFor(
      "document.querySelectorAll('.document-content [data-split-control]').length===2"
    );
    await click(handle);
    await press(client, "ArrowLeft", 37, 3);
    await driver.waitFor("document.querySelector('.pane-active').ariaLabel==='左ペイン'");
    assert.equal(await stored(), 0.5);
    await press(client, "ArrowRight", 39, 3);
    await driver.waitFor("document.querySelector('.pane-active').ariaLabel==='右ペイン'");
    await click(handle);
    for (let i = 0; i < 5; i++) await press(client, "ArrowRight", 39);
    await ready(550.2, 366.8, 60);
    const saved = await stored();
    await resize(843);
    await ready(280, 280, 50);
    assert.ok(
      await driver.evaluate(
        `document.activeElement.matches('${handle}[aria-valuemin="50"][aria-valuemax="50"][aria-disabled="true"]')`
      )
    );
    await press(client, "ArrowLeft", 37);
    const layout = await driver.evaluate(`(async()=>{
      const actions=await import('/src/lib/actions/layout-actions.ts');
      return actions.captureLayout('Split position');
    })()`);
    assert.equal(layout.session.workspace.splitRatio, saved);
    await resize(842);
    await driver.waitFor(
      "document.activeElement.matches('button[aria-pressed=true]') && document.activeElement.textContent.trim()==='右ペイン'"
    );
    await resize(1200);
    await ready(550.2, 366.8, 60);
    await driver.waitFor(`document.activeElement.matches('${handle}')`);
    assert.equal(
      await driver.evaluate("document.querySelector('.pane-active').ariaLabel"),
      "右ペイン"
    );
    await resize(860);
    await ready(297, 280, 51.5);
    await press(client, "ArrowRight", 39);
    assert.equal(await stored(), saved);
    await press(client, "ArrowLeft", 37);
    await ready(285.46, 291.54, 49.5);
    const origin = await clickPaletteCommand(driver, client, "view.adjustSplit");
    await driver.waitFor(`document.querySelector('${dialog}')?.contains(document.activeElement)`);
    await click(dialog + " #split-range");
    await press(client, "Tab", 9, 8);
    await driver.waitFor(
      `document.activeElement.matches('${dialog} .width-actions button:last-child')`
    );
    const first = dialog + " .width-actions button:first-child";
    await click(first);
    await ready(297, 280, 51.5);
    assert.ok(
      await driver.evaluate(`document.activeElement.matches('${first}[aria-disabled=true]')`)
    );
    await click(dialog + " .width-actions button:nth-child(2)");
    await ready(288.5, 288.5, 50);
    await press(client, "Escape", 27);
    await driver.waitFor(`document.activeElement.matches('${origin}')`);
    assert.equal(await stored(), 0.5);
    // 等分しか表示できないときに採ったレイアウトから、元の 60% を復元する。
    await driver.evaluate(`(async()=>{
      const actions=await import('/src/lib/actions/layout-actions.ts');
      await actions.applyLayout(${JSON.stringify(layout)});
    })()`);
    await ready(297, 280, 51.5);
    await resize(1200);
    await ready(550.2, 366.8, 60);
    // タブ移動元にフォーカスが残っていても、調整後に移動先で読み続ける。
    const other = path.join(workDir, "fixtures", "split-transfer.md");
    writeFileSync(other, "# 西岸\n\n" + "水位を記録する。\n\n".repeat(100));
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(other.replaceAll("\\", "/"))})`
    );
    await driver.waitFor("document.querySelector('.pane-active h1')?.textContent.includes('西岸')");
    await click('.pane-active button[aria-label="タブを左側へ移動"]');
    await driver.waitFor("document.querySelector('.pane-active').ariaLabel==='左ペイン'");
    await press(client, "p", 80, 10, "KeyP");
    await driver.waitFor("document.activeElement.matches('input[aria-controls=picker-results]')");
    await client.send("Input.insertText", { text: "view.adjustSplit" });
    await driver.waitFor(
      "document.querySelector('.picker-result-detail')?.textContent === 'view.adjustSplit'"
    );
    await press(client, "Enter", 13);
    await driver.waitFor(`document.querySelector('${dialog}')?.contains(document.activeElement)`);
    await click(first);
    await press(client, "Escape", 27);
    await driver.waitFor(`!document.querySelector('${dialog}')`);
    assert.equal(
      await driver.evaluate("document.querySelector('.pane-active').ariaLabel"),
      "左ペイン"
    );
    await press(client, "F6", 117);
    await press(client, "PageDown", 34);
    await driver.waitFor("document.querySelector('.pane-active .document-content').scrollTop > 0");
    assert.equal(
      await driver.evaluate(
        "document.querySelector('.viewer-pane:not(.pane-active) .document-content').scrollTop"
      ),
      0
    );
    await click('button[aria-label="分割を解除"]');
    await driver.waitFor("document.querySelectorAll('.viewer-pane').length===1");
  } finally {
    await setWidth(before);
    await setPanels(driver, ...previous);
    await client.send("Emulation.clearDeviceMetricsOverride");
    client.close();
  }
}

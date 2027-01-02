import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createStoredZipEntries } from "./fixtures.mjs";
import { pointer, press, setPanels } from "./focus-visibility.mjs";

const CTRL = 2;
const SHIFT = 8;
const input = "document.activeElement.matches('input[aria-controls=picker-results]')";
const rows = ".picker-result";
const activeTitle = "document.querySelector('.viewer-pane .markdown-body h1')?.textContent";

async function showGuide(driver, client) {
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await press(client, "p", 80, CTRL | SHIFT, "KeyP");
  await driver.waitFor(input);
  await client.send("Input.insertText", { text: "readingGuide.open" });
  await driver.waitFor(
    "document.querySelector('.picker-result-detail')?.textContent==='readingGuide.open'"
  );
  await press(client, "Enter", 13);
  await driver.waitFor(
    `${input} && document.querySelectorAll('.described [role=option]').length === 3`
  );
  return driver.evaluate(`[...document.querySelectorAll('${rows}')].map(row=>({
    path:row.querySelector('.picker-result-label').textContent.trim(),
    reason:row.querySelector('.picker-result-detail').textContent.trim()
  }))`);
}

export async function verifyReadingGuide(driver, workDir) {
  const folder = path.join(workDir, "guide");
  const archive = path.join(workDir, "guide.zip");
  const entries = [
    [
      "README.md",
      "# Project\n\n[Documents](docs/)\n\n## はじめに\n\n[Hidden](.private.md) [Local](local.md) [Start](docs/one.md)",
    ],
    [".private.md", "# Private"],
    ["docs/index.md", "# All documents\n\n[Start](one.md) [Reference](api.md)"],
    ["docs/one.md", "# First steps"],
    ["docs/api.md", "# Reference"],
    ...Array.from({ length: 100 }, (_, i) => ["notes/" + i + ".md", "# Note " + i]),
  ];
  for (const [name, content] of entries) {
    const file = path.join(folder, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  writeFileSync(archive, createStoredZipEntries(entries));
  mkdirSync(path.join(folder, ".git"));
  writeFileSync(path.join(folder, ".gitignore"), "local.md\n");
  writeFileSync(path.join(folder, "local.md"), "# Local");
  const client = await driver.connect();
  await driver.evaluate("window.__e2e.resetSession()");
  const panels = await setPanels(driver, false, false);
  try {
    const root = JSON.stringify(folder.replaceAll("\\", "/"));
    // ネイティブの確認ダイアログを介さず、テスト用フォルダーだけを開く。
    await driver.evaluate(`(async()=>{
      await (await import('/src/lib/actions/security.ts')).authorizeDevPath(${root});
      const {registerNativeSource, listSourceEntries, rootDocument} = await import('/src/lib/document-sources.ts');
      const {explorerStore} = await import('/src/lib/stores/explorer.svelte.ts');
      const source = await registerNativeSource(${root});
      explorerStore.setRoot(${root}, await listSourceEntries(rootDocument(source), true), source);
    })()`);
    assert.equal(
      await driver.evaluate(
        "performance.getEntriesByType('resource').some(r=>r.name.includes('/reading-guide/guide.ts'))"
      ),
      false
    );
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(path.join(folder, "docs", "api.md").replaceAll("\\", "/"))})`
    );
    await driver.waitFor(`${activeTitle} === 'Reference'`);
    const origin = ".viewer-pane [data-tab-drag-handle][aria-current=page]";
    await driver.evaluate(`document.querySelector('${origin}').focus()`);
    const native = await showGuide(driver, client);
    // 本文の確認件数に達しても、一覧を最後まで探索できた場合は上限を表示しない。
    assert.equal(await driver.evaluate("document.querySelector('.guide-notice') === null"), true);
    assert.deepEqual(
      native.map((row) => row.path),
      ["README.md", "docs/index.md", "docs/one.md"]
    );
    assert.equal(new Set(native.map((row) => row.reason)).size, 3);
    const { nodes } = await client.send("Accessibility.getFullAXTree");
    for (const { path, reason } of native) {
      assert.ok(
        nodes.some(
          (node) =>
            node.role?.value === "option" &&
            node.name?.value.includes(path) &&
            node.name.value.includes(reason)
        )
      );
    }
    await press(client, "Escape", 27);
    await driver.waitFor(
      `document.activeElement.matches('${origin}') && ${activeTitle} === 'Reference'`
    );
    await showGuide(driver, client);
    await press(client, "ArrowUp", 38);
    await driver.waitFor(
      "document.activeElement.getAttribute('aria-activedescendant') === 'picker-result-2'"
    );
    await press(client, "ArrowDown", 40);
    await press(client, "ArrowDown", 40);
    await driver.waitFor(
      "document.activeElement.getAttribute('aria-activedescendant') === 'picker-result-1' && document.querySelector('#picker-result-1[aria-selected=true]')"
    );
    await press(client, "Enter", 13);
    await driver.waitFor(`${activeTitle} === 'All documents'`);

    const openArchive = `window.__e2e.openArchive(${JSON.stringify(archive.replaceAll("\\", "/"))})`;
    await driver.evaluate(openArchive);
    await showGuide(driver, client);
    await press(client, "Tab", 9);
    await driver.waitFor("document.activeElement.matches('#picker-result-0')");
    await driver.evaluate(openArchive);
    await driver.waitFor(
      `${input} && document.querySelectorAll('.described [role=option]').length === 3`
    );
    await press(client, "Escape", 27);
    await driver.waitFor(
      `!document.querySelector('.picker-dialog') && ${activeTitle} === 'All documents'`
    );
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 440,
      height: 620,
      deviceScaleFactor: 1,
      mobile: false,
    });
    assert.deepEqual(await showGuide(driver, client), native);
    assert.equal(
      await driver.evaluate(
        "[...document.querySelectorAll('.picker-result')].every(row=>row.scrollWidth<=row.clientWidth)"
      ),
      true
    );
    await pointer(driver, client, "#picker-result-2", "click");
    await driver.waitFor(`${activeTitle} === 'First steps'`);
    // 古い履歴のソース ID が解放された後、同じ ZIP を開き直して履歴から再登録する。
    const visit = await driver.evaluate(`(async()=>{
      const {historyStore} = await import('/src/lib/stores/history.svelte.ts');
      return historyStore.entries[historyStore.index];
    })()`);
    assert.equal(visit.path, await driver.evaluate("window.__e2e.getState().activeTab.path"));
    await driver.evaluate("window.__e2e.resetSession()");
    await driver.evaluate(openArchive);
    assert.equal(
      await driver.evaluate(`(async()=>{
      const {reopenDocument} = await import('/src/lib/actions/reopen-document.ts');
      const {captureOpenTarget} = await import('/src/lib/actions/workspace-actions.ts');
      return reopenDocument(${JSON.stringify(visit)},captureOpenTarget(),()=>true);
    })()`),
      true
    );
    await driver.waitFor(`${activeTitle} === 'First steps'`);
    assert.notEqual(visit.path, await driver.evaluate("window.__e2e.getState().activeTab.path"));
    assert.deepEqual(await showGuide(driver, client), native);
    await press(client, "Escape", 27);
  } finally {
    await client.send("Emulation.clearDeviceMetricsOverride");
    client.close();
    await driver.evaluate("window.__e2e.resetSession()");
    await setPanels(driver, ...panels);
  }
}

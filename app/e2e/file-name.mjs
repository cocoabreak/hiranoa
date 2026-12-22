import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { createStoredZipEntries } from "./fixtures.mjs";
import { pointer, press, setPanels } from "./focus-visibility.mjs";

export async function verifyFileNames(driver, workDir) {
  const names = ["１", "２"].map(
    (n) => `湖畔の観察記録と写真照合のための長いファイル名・第${n}班.md`
  );
  const folder = "湖畔の写真を整理して撮影時刻と照合するための資料・初日";
  const deep = "W".repeat(3500) + ".md";
  const depth = 12;
  const archive = path.join(workDir, "long-names.zip");
  const count = 1000;
  writeFileSync(
    archive,
    createStoredZipEntries([
      [`${folder}/${"sub/".repeat(depth - 1)}${deep}`, "# Notes"],
      ...Array.from({ length: count }, (_, i) => [
        `Field notes and photos - northern pier ${i}.md`,
        "# Field",
      ]),
      ...names.map((name) => [name, "# Group"]),
    ])
  );
  await driver.evaluate("window.__e2e.resetSession()");
  const client = await driver.connect();
  const previous = await setPanels(driver, true, false);
  const settings = "(await import('/src/lib/stores/settings.svelte.ts')).settingsStore";
  const ui = "(await import('/src/lib/stores/ui.svelte.ts')).uiStore";
  const [width, previousTab] = await driver.evaluate(
    `(async () => [${settings}.settings.sidebarWidth, ${ui}.sidebarActiveTab])()`
  );
  const resize = (value) =>
    driver.evaluate(`(async () => ${settings}.setSidebarWidth(${value}))()`);
  const item = (name) => `[role=treeitem][aria-label="${name}"]`;
  const row = (name) => `${item(name)} > [data-tree-row]`;
  const tip = "document.querySelector('[data-full-name]')";
  const full = (name) => driver.waitFor(`${tip}?.textContent === '${name}'`);
  const key = (name, code, modifiers) => press(client, name, code, modifiers);
  try {
    await resize(224);
    await driver.evaluate(
      `window.__e2e.openArchive(${JSON.stringify(archive.replaceAll("\\", "/"))})`
    );
    await driver.waitFor(`document.querySelector('${row(folder)} [data-full]')`);
    assert.equal(
      await driver.evaluate("document.querySelectorAll('[data-tree-row]').length"),
      count + 3
    );
    // 画面外の行を含む全件を短縮していないことを確認する。
    assert.ok(
      (await driver.evaluate("document.querySelectorAll('[data-tree-row] [data-full]').length")) <
        count
    );
    await pointer(driver, client, row(folder), "hover");
    await full(folder);
    await pointer(driver, client, "[data-full-name]", "hover");
    await full(folder);
    await key("Escape", 27);
    await driver.waitFor(`!${tip}`);
    // 最下部に一部だけ見える行に移ると、フォーカスに伴って一覧もスクロールする。
    const next = await driver.evaluate(`(() => {
      const rows = [...document.querySelectorAll("[data-tree-row]")];
      const scroller = rows[0].closest('[role=tree]').parentElement;
      scroller.scrollTop = 5;
      const bottom = scroller.getBoundingClientRect().bottom;
      const i = rows.findIndex((r) => r.getBoundingClientRect().bottom > bottom);
      rows[i-1].parentElement.focus();
      return rows[i].parentElement.ariaLabel;
    })()`);
    await key("ArrowDown", 40);
    await full(next);
    await key("End", 35);
    await full(names[1]);
    await key("ArrowUp", 38);
    await full(names[0]);
    for (const [i, name] of names.entries()) {
      const label = await driver.evaluate(
        `document.querySelector('${row(name)} .truncate').textContent`
      );
      assert.ok(
        label.startsWith("湖畔") && label.endsWith(name.slice(-6)) && label.includes("…"),
        `${i}: ${label}`
      );
    }
    await key("Escape", 27);
    await driver.waitFor(`!${tip} && document.activeElement.matches('${item(names[0])}')`);
    await resize(480);
    await driver.waitFor(
      `document.querySelector('${row(names[0])} .truncate').textContent === '${names[0]}'`
    );
    await resize(224);
    await driver.waitFor(`document.querySelector('${row(names[0])} [data-full]')`);
    await key("Enter", 13);
    const button = `[data-tab-drag-handle][aria-label="${names[0]}"]`;
    await driver.waitFor(
      `document.querySelector('${button} [data-full]')?.textContent.endsWith("第１班.md")`
    );
    await driver.evaluate(`document.querySelector('${button} + button').focus()`);
    await key("Tab", 9, 8);
    await driver.waitFor(
      `document.activeElement.matches('${button}') && ${tip}?.textContent.endsWith("long-names.zip / ${names[0]}")`
    );
    const { nodes } = await client.send("Accessibility.getFullAXTree");
    const named = nodes.filter((node) => !node.ignored && node.name?.value === names[0]);
    assert.ok(named.some((node) => node.role.value === "treeitem"));
    const tab = named.find((node) => node.role.value === "button");
    assert.ok(tab?.description?.value.endsWith("long-names.zip /"));
    assert.ok(!nodes.some((node) => node.name?.value?.startsWith("湖畔の観察…")));
    await press(client, "b", 66, 2, "KeyB");
    await driver.waitFor(`!${tip} && !document.querySelector('aside [role=tree]')`);
    await press(client, "b", 66, 2, "KeyB");
    await driver.waitFor(`document.querySelector('${item(folder)}')`);
    await resize(160);
    await driver.evaluate(`document.querySelector('${item(folder)}').focus()`);
    for (let level = 1; level <= depth; level++) {
      await key("ArrowRight", 39);
      await driver.waitFor(`document.activeElement.querySelector('[aria-level="${level + 1}"]')`);
      await key("ArrowRight", 39);
    }
    await driver.waitFor(`${tip}?.textContent.length === ${deep.length} &&
      document.activeElement.querySelector('[data-full]').clientWidth > 0`);
    await key("PageDown", 34);
    await driver.waitFor(`${tip}?.scrollTop > 0`);
    await key("PageUp", 33);
    await driver.waitFor(`${tip}?.scrollTop === 0`);
    await key("Tab", 9);
    await driver.waitFor(`!${tip}`);

    // 監視による再取得と同様に、フォーカス行の DOM を残したまま上の行を削除する。
    const keepLast = (size) =>
      driver.evaluate(`(async () => {
        const { explorerStore: s } = await import('/src/lib/stores/explorer.svelte.ts');
        s.setRoot(s.rootPath, s.tree.slice(-${size}), s.source);
      })()`);
    await resize(224);
    await keepLast(3);
    await driver.waitFor(`document.querySelector('${row(names[0])} [data-full]')`);
    await driver.evaluate(`document.querySelector('${item(names[1])}').focus()`);
    await key("ArrowUp", 38);
    await full(names[0]);
    await keepLast(2);
    await driver.waitFor(
      `!${tip} && document.activeElement.matches('${item(names[0])}[data-tree-index="0"]')`
    );
  } finally {
    client.close();
    await driver.evaluate("window.__e2e.resetSession()");
    await resize(width);
    await driver.evaluate(
      `(async () => ${ui}.setSidebarActiveTab(${JSON.stringify(previousTab)}))()`
    );
    await setPanels(driver, ...previous);
  }
}

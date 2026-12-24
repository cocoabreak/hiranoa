import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { press } from "./focus-visibility.mjs";

export async function verifyRestorePrompt(driver, fixturePath) {
  const SHIFT = 8;
  // 通常の保存先を参照している場合は、内容をログに出さず、キーを送る前に中断する。
  assert.ok(path.isAbsolute(fixturePath));
  const isolated = await driver.evaluate(`(async () => {
    const saved = await window.__TAURI_INTERNALS__.invoke('load_app_state', { kind: 'tabs' });
    const panes = saved?.workspace?.panes;
    return panes?.length === 1 && panes[0]?.tabs?.length === 1 &&
      panes[0].tabs[0]?.path === ${JSON.stringify(fixturePath)};
  })()`);
  assert.equal(isolated, true, "検証用のセッションを確認できません");
  const labels = await driver.evaluate(`(async () => {
    const { m } = (await import('/src/lib/i18n/index.svelte.ts')).i18n;
    return { ...m.sessionRestore, menu: m.titlebar.menu };
  })()`);
  const group = `[role="group"][aria-label="${labels.group}"]`;
  await driver.waitFor(`document.querySelector('${group}') !== null`);
  assert.equal(await driver.evaluate("document.activeElement === document.body"), true);
  const client = await driver.connect();
  try {
    await press(client, "Enter", 13);
    for (const [name, reverse] of [
      [labels.restore, false],
      [labels.discard, false],
      [labels.menu, false],
      [labels.discard, true],
    ]) {
      await press(client, "Tab", 9, reverse ? SHIFT : 0);
      const current = await driver.evaluate(`(() => {
        const el = document.activeElement;
        return [el.getAttribute('aria-label') || el.textContent.trim(), el.matches(':focus-visible')];
      })()`);
      assert.deepEqual(current, [name, true]);
    }
    await press(client, "Enter", 13);
    await driver.waitFor(
      `!document.querySelector('${group}') && !!document.querySelector('main.home')`
    );
  } finally {
    client.close();
  }
}

export async function verifyReadingHome(driver) {
  await driver.waitFor("document.querySelector('main.home .landscape') !== null");
  assert.equal(await driver.evaluate("document.querySelectorAll('aside').length"), 0);
  await driver.click('[data-panel="search"]');
  await driver.waitFor("document.activeElement.matches('aside input[type=text]')");
  for (const panel of ["links", "recent", "explorer"]) {
    await driver.click(`[data-panel="${panel}"]`);
    await driver.waitFor(
      `document.querySelector('[data-panel="${panel}"]').getAttribute('aria-pressed') === 'true'`
    );
  }
  await driver.click('[data-panel="explorer"]');
  await driver.waitFor("!document.querySelector('aside')");
  const client = await driver.connect();
  try {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 600,
      height: 680,
      deviceScaleFactor: 1,
      mobile: false,
    });
    // ResizeObserver switches the panel to drawer mode after the viewport changes.
    await driver.waitFor(`(async () =>
      innerWidth === 600 && (await import('/src/lib/actions/panels.svelte.ts')).panels.compact)()`);
    for (const name of ["explorer", "recent"]) {
      await driver.evaluate(`(() => {
        const button=document.querySelector('[data-panel="${name}"]');
        button.focus();
        button.click();
      })()`);
      await driver.waitFor("!!document.activeElement.closest('[role=dialog] aside')");
    }
    await driver.evaluate(
      "document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))"
    );
    await driver.waitFor(
      "!document.querySelector('[role=dialog]') && document.activeElement.matches('[data-panel=recent]')"
    );
  } finally {
    await client.send("Emulation.clearDeviceMetricsOverride");
    client.close();
  }
  await driver.waitFor(`(async () =>
    !(await import('/src/lib/actions/panels.svelte.ts')).panels.compact)()`);
  await driver.click("main.home .home-action:has(.lucide-book-open)");
  await driver.waitFor(
    "!!document.querySelector('.markdown-body table') && !!document.querySelector('aside .outline-entry')"
  );
  await driver.key("Ctrl+W");
  await driver.waitFor("!!document.querySelector('main.home')");
  assert.equal(await driver.evaluate("document.querySelectorAll('main.home .row').length"), 0);
}

export async function verifyDecoratedSearch(driver, workDir) {
  const file = path.join(workDir, "reading.md").replaceAll("\\", "/");
  const text = [
    "---",
    "title: Reading",
    "---",
    "# Lake",
    "",
    "朝の**光**が[水面](related.md)を照らす。",
    "",
    "静かな朝の*光*が`水面`を照らす。",
    "",
    "朝の光が水面を照らす。",
    "",
    "朝の光が",
    "",
    "水面",
    "",
    "The lake was **still** at sunrise.\n\n".repeat(2200),
    "## Last page",
  ].join("\n");
  writeFileSync(file, text);
  await driver.evaluate(`window.__e2e.openMarkdownFile(${JSON.stringify(file)})`);
  await driver.waitFor("document.querySelector('.markdown-body h2')?.textContent === 'Last page'");
  const body = ".markdown-body";
  const current = `[...document.querySelectorAll('${body} .search-match-current')].map(node=>node.textContent).join('')`;
  const input = ".find-panel input";
  await driver.key("Ctrl+F");
  await driver.waitFor(`document.activeElement.matches('${input}')`);
  const query = async (value) => {
    await driver.evaluate(`(() => {
      const input = document.querySelector('${input}');
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    // 前の検索と一致文字列が同じでも、新しい条件の結果がそろってから照合する。
    if (value)
      await driver.waitFor('!!document.querySelector(".find-panel [role=status]")?.textContent');
  };
  await query("朝の光が水面");
  await driver.waitFor(
    `${current} === '朝の光が水面' && document.querySelectorAll('mark.search-match').length === 3`
  );
  const result = ".find-panel [role=region] button";
  assert.equal(await driver.evaluate(`document.querySelectorAll('${result}').length`), 3);
  await driver.click(result + ":nth-of-type(2)");
  await driver.waitFor(`!!document.querySelector('${body} code .search-match-current')`);
  assert.equal(await driver.evaluate(current), "朝の光が水面");
  await driver.click(".find-panel button[aria-pressed]");
  await query("朝の.が水面");
  await driver.waitFor(
    `!!document.querySelector('${body} a .search-match-current') && ${current} === '朝の光が水面'`
  );
  await driver.click("footer button[aria-pressed]");
  await driver.waitFor("!!document.querySelector('[data-source-content]')");
  await query("^朝の光が水面");
  await driver.waitFor(
    `${current} === '朝の光が水面' && document.querySelectorAll('[data-source-content] mark.search-match').length === 1`
  );
  await driver.click("footer button[aria-pressed]");
  await driver.waitFor(
    "!!document.querySelector('.markdown-body h1') && document.querySelectorAll('.markdown-body mark.search-match').length === 2"
  );
  await driver.click(".find-panel button[aria-pressed]");
  await query("");
  await driver.waitFor("!document.querySelector('.markdown-body .search-match')");
  await driver.click(".find-panel button:has(.lucide-x)");
  assert.equal(
    await driver.evaluate(`document.querySelector('${body} a')?.getAttribute('href')`),
    "related.md"
  );
  await driver.key("Ctrl+W");
  await driver.waitFor(
    "!document.querySelector('.markdown-body h2') || document.querySelector('.markdown-body h2').textContent !== 'Last page'"
  );
}

export async function verifyNarrowSearch(driver, archive) {
  await driver.evaluate(
    `window.__e2e.openArchive(${JSON.stringify(archive.replaceAll("\\", "/"))})`
  );
  await driver.evaluate("window.__e2e.openArchiveEntry('inside.md')");
  await driver.waitFor(
    "document.querySelector('.markdown-body')?.textContent.includes('zip-smoke-marker')"
  );
  const client = await driver.connect();
  try {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 600,
      height: 680,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await driver.waitFor(`(async () =>
      innerWidth === 600 && (await import('/src/lib/actions/panels.svelte.ts')).panels.compact)()`);
    await driver.key("Ctrl+F");
    await driver.waitFor("document.activeElement.matches('.find-panel input')");
    await driver.evaluate(`(() => {
      const input = document.activeElement;
      input.value = "Archive";
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await driver.waitFor("window.__e2e.getState().search.query === 'Archive'");
    await driver.key("Ctrl+Shift+F");
    await driver.waitFor("document.activeElement.matches('[role=dialog] aside input[type=text]')");
    await driver.evaluate(`(() => {
      const input=document.activeElement;
      input.value='zip-smoke-marker';
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.form.requestSubmit();
    })()`);
    await driver.waitFor("!!document.querySelector('[role=dialog] aside li button')");
    const tabs = await driver.evaluate("document.querySelectorAll('[data-tab-id]').length");
    await driver.click("[role=dialog] aside li button");
    await driver.waitFor(`!document.querySelector('[role=dialog] aside') &&
      document.activeElement.matches('.find-panel input') &&
      document.activeElement.value==='zip-smoke-marker' &&
      document.querySelector('.markdown-body mark.search-match-current')?.textContent==='zip-smoke-marker'`);
    await press(client, "F6", 117);
    await driver.waitFor(`document.activeElement.matches('.markdown-body p') &&
      document.activeElement.querySelector('mark.search-match-current')?.textContent==='zip-smoke-marker'`);
    assert.equal(await driver.evaluate("document.querySelectorAll('[data-tab-id]').length"), tabs);
  } finally {
    await client.send("Emulation.clearDeviceMetricsOverride");
    client.close();
    await driver.evaluate("window.__e2e.resetSession()");
  }
}

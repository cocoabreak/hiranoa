import assert from "node:assert/strict";
import { copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { pointer, press, setPanels } from "./focus-visibility.mjs";

const CTRL = 2,
  SHIFT = 8,
  ALT = 1;
const back = '.titlebar button[aria-describedby="nav-back-detail"]';
const forward = '.titlebar button[aria-describedby="nav-forward-detail"]';
const afternoon = "午後の読み合わせ";
const photos = "写真の仕分け";
const outline = (title) => `.outline-entry[title="${title}"]`;
const quoted = (file) => JSON.stringify(file.replaceAll("\\", "/"));

function zoom(driver, value) {
  return driver.evaluate(`(async () => {
    const { settingsStore: s } = await import('/src/lib/stores/settings.svelte.ts');
    const previous = s.settings.contentZoom;
    s.setContentZoom(${value});
    return previous;
  })()`);
}

// 製品の位置記録とは別に、評価用文書の対象段落を一文字ずつ測る。
function firstLine(driver, offset = null) {
  return driver.evaluate(`(() => {
    const root = document.querySelector(".markdown-body");
    const paragraph = root.querySelector('p[data-source-line="99"]');
    const text = paragraph.firstChild;
    const selected = ${JSON.stringify(offset)};
    for (let i = 0; i < text.length; i++) {
      const range = new Range();
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const y = range.getBoundingClientRect().top - root.getBoundingClientRect().top;
      if (selected === null ? y >= 0 : i === selected)
        return { i, y, lineHeight: parseFloat(getComputedStyle(paragraph).lineHeight) };
    }
  })()`);
}

const heights = `[...document.querySelectorAll(".markdown-body")].map(root => {
  const heading = root.querySelector('h2[data-logical-id="午後の読み合わせ"]');
  return heading?.getBoundingClientRect().top - root.getBoundingClientRect().top;
})`;

// 見出しの選択と文書切り替えを混ぜて、表示した本文と行を往復で照合する。
async function verifyNavigation(driver, client, directory, jump) {
  const file = path.join(directory, "資料.md");
  writeFileSync(
    file,
    "# 資料\n\n## 撮影機材\n\n" +
      "レンズの使い方。\n\n".repeat(80) +
      "## 参考資料\n\n" +
      "記録。\n\n".repeat(50)
  );
  const top = (selector) => `(() => {
    const root = document.querySelector('.markdown-body');
    const element = root?.querySelector(${JSON.stringify(selector)});
    return element && element.getBoundingClientRect().top - root.getBoundingClientRect().top;
  })()`;
  const afterLayout = () =>
    driver.evaluate(
      "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(()=>done(true))))"
    );
  const read = async (selector, delta) => {
    await driver.waitFor(`(${top(selector)}) != null`);
    // 幅変更や新規タブの初回表示を終えてから、試験開始位置を 1 回だけ設定する。
    await afterLayout();
    await driver.evaluate(
      `document.querySelector('.markdown-body').scrollTop += (${top(selector)}) + ${delta}`
    );
    await driver.waitFor(`Math.abs((${top(selector)}) + ${delta}) <= 1`);
    await afterLayout();
    return { selector, y: await driver.evaluate(top(selector)) };
  };
  const move = async (direction, { selector, y }, arrow = false) => {
    const previous = direction === -1;
    if (arrow) await pointer(driver, client, previous ? back : forward, "click");
    else await press(client, previous ? "ArrowLeft" : "ArrowRight", previous ? 37 : 39, ALT);
    await driver.waitFor(`document.activeElement.matches('.markdown-body') &&
      (${top(selector)}) != null && Math.abs((${top(selector)}) - ${y}) <= 2`);
    // 到着直後のフレームでは位置だけが合い、履歴の確定が次フレームになることがある。
    await driver.waitFor(`(async () => {
      const {historyStore} = await import('/src/lib/stores/history.svelte.ts');
      return !historyStore.request;
    })()`);
  };

  const paragraph = await read('p[data-source-line="99"]', 14);
  await jump(photos);
  await driver.waitFor("!!document.querySelector('.markdown-body .mermaid-rendered svg')");
  const diagram = await read(".mermaid-rendered", 80);
  await driver.evaluate(`window.__e2e.openMarkdownFile(${quoted(file)})`);
  const camera = await read('h2[data-logical-id="撮影機材"]', 160);
  await jump("参考資料");
  const ref = 'h2[data-logical-id="参考資料"]';
  const last = { selector: ref, y: await driver.evaluate(top(ref)) };
  await move(-1, camera);
  await driver.waitFor(
    `document.querySelector('${back}')?.title.includes('field-notes.md\\n写真の仕分け')`
  );
  await move(-1, diagram, true);
  await move(-1, paragraph);
  await move(1, diagram);
  await move(1, camera, true);
  await move(1, last);
  assert.equal(await driver.evaluate(`!!document.querySelector('${forward}')`), false);

  // タブ順で切り替えてから新たな目次移動で分岐する。
  await move(-1, camera);
  await press(client, "Tab", 9, CTRL);
  await driver.waitFor("!!document.querySelector('.markdown-body .mermaid-rendered')");
  await driver.waitFor(`!document.querySelector('${forward}')`);
  await driver.waitFor(`Math.abs((${top(diagram.selector)}) - ${diagram.y}) <= 2`);
  await jump("時計の合わせ方");
  await move(-1, diagram);
}

export async function verifyReadingPosition(driver, workDir, archive) {
  const directory = path.join(workDir, "fixtures");
  for (const name of ["field-notes.md", "book.png"]) {
    copyFileSync(
      new URL(`../../docs/accessibility/stage-c/${name}`, import.meta.url),
      path.join(directory, name)
    );
  }
  const client = await driver.connect();
  const resize = (width) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const click = (selector) => pointer(driver, client, selector, "click");
  const enter = () => press(client, "Enter", 13);
  const toggle = () => press(client, "j", 74, CTRL, "KeyJ");
  const watchScroll = () =>
    driver.evaluate(`(() => {
      const root = document.querySelector(".markdown-body");
      window.__readingScrollEnded = false;
      root.addEventListener("scrollend", () => { window.__readingScrollEnded = true; }, { once: true });
    })()`);
  const jump = async (title, byKeyboard = false) => {
    const selector = JSON.stringify(outline(title));
    await driver.waitFor(`!!document.querySelector(${selector})`);
    await watchScroll();
    if (byKeyboard) {
      await driver.evaluate(`document.querySelector(${selector}).previousElementSibling.focus()`);
      await press(client, "Tab", 9);
      await driver.waitFor(`document.activeElement.matches(${selector})`);
      await enter();
    } else await click(outline(title));
    await driver.waitFor("window.__readingScrollEnded");
    await driver.waitFor(
      `document.activeElement.matches(".markdown-body :is(h1,h2,h3,h4,h5,h6)") &&
       (!document.querySelector(".pane-active") || !!document.activeElement.closest(".pane-active")) &&
       document.activeElement.textContent.trim()===${JSON.stringify(title)}`
    );
  };
  const returned = () =>
    driver.waitFor(`document.activeElement.matches('.markdown-body') &&
    !!document.querySelector('${forward}')`);
  const previous = await setPanels(driver, true, true, "toc");
  const previousZoom = await zoom(driver, 100);
  try {
    await resize(1920);
    await driver.evaluate("window.__e2e.resetSession()");
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${quoted(path.join(directory, "field-notes.md"))})`
    );
    await driver.waitFor("!!document.querySelector('.markdown-body img')?.naturalWidth");
    assert.equal(await driver.evaluate("!!document.querySelector('.toc-return')"), false);
    await jump(photos);
    await driver.waitFor("!!document.querySelector('.mermaid-rendered')");
    await jump(afternoon, true);
    const [before] = await driver.evaluate(heights);
    assert.ok(before >= 0 && before < 50);
    await press(client, "\\", 220, CTRL, "Backslash");
    await driver.waitFor(`document.querySelector('.pane-active:last-child') &&
      document.querySelectorAll('.markdown-body img').length === 2 &&
      [...document.querySelectorAll('.markdown-body img')].every(img => img.naturalWidth > 0) &&
      (${heights}).every(y => Math.abs(y - ${before}) <= 2)`);
    const [left, right] = await driver.evaluate(heights);
    assert.ok(Math.abs(left - before) <= 2 && Math.abs(right - before) <= 2);
    await pointer(driver, client, ".pane-active .markdown-body", "wheel");
    await driver.waitFor(`(${heights})[1] < 0`);
    await click(back);
    await returned();
    assert.ok(Math.abs((await driver.evaluate(heights))[0] - before) <= 2);
    // 操作していない側のピン留めを統合しても、残す側の閲覧位置を保つ。
    const pin = ".pane-active .active-tab button:nth-of-type(2)";
    await click(pin);
    await press(client, "ArrowLeft", 37, CTRL | ALT);
    await driver.waitFor(`!!document.querySelector('${back}')`);
    await click(back);
    await returned();
    await jump(afternoon);
    const [beforeMerge] = await driver.evaluate(heights);
    await press(client, "\\", 220, CTRL | SHIFT, "Backslash");
    await driver.waitFor("document.querySelectorAll('.viewer-pane').length === 1");
    await driver.waitFor(`Math.abs((${heights})[0] - ${beforeMerge}) <= 2 &&
      document.querySelectorAll('.active-tab button').length === 2`);
    await click(".active-tab button:nth-of-type(2)");

    await jump("時計を二度写す");
    // 復帰前の準備だけで位置を設定し、操作後は DOM を計測するだけにする。
    await driver.evaluate(`(() => {
      const root = document.querySelector(".markdown-body");
      const p = root.querySelector('p[data-source-line="99"]');
      root.scrollTop += p.getBoundingClientRect().top - root.getBoundingClientRect().top + 14;
    })()`);
    const marker = await firstLine(driver);
    assert.ok(marker.i > 0);
    await jump(photos);
    await driver.waitFor(`document.querySelector('${back}')?.title.includes('時計を二度写す')`);
    await zoom(driver, 200);
    await click(back);
    await returned();
    const actual = await firstLine(driver, marker.i);
    assert.ok(actual.y >= 0 && Math.abs(actual.y - marker.y) <= actual.lineHeight);
    assert.ok(actual.lineHeight > marker.lineHeight);

    // 本文にフォーカスを置いたままドロワーを開いても移動を妨げない。
    await zoom(driver, 100);
    await resize(900);
    await driver.waitFor("!document.querySelector('.outline-entry')");
    assert.equal(await driver.evaluate("!!document.querySelector('.toc-return')"), false);
    const start = await driver.evaluate("document.querySelector('.markdown-body').scrollTop");
    await toggle();
    await jump(photos);
    await driver.waitFor("!document.querySelector('#toc-drawer')");
    await toggle();
    await driver.waitFor("document.querySelector('#toc-drawer .outline-entry')");
    assert.equal(
      await driver.evaluate("!!document.querySelector('#toc-drawer .toc-return')"),
      false
    );
    await press(client, "Escape", 27);
    await driver.waitFor("!document.querySelector('#toc-drawer')");
    await press(client, "p", 80, CTRL | SHIFT, "KeyP");
    await driver.waitFor("document.activeElement.matches('.picker-input input')");
    await client.send("Input.insertText", { text: "nav.back" });
    await driver.waitFor(
      "document.querySelector('.picker-result-detail')?.textContent === 'nav.back'"
    );
    await enter();
    await driver.waitFor(`document.activeElement.matches(".markdown-body") &&
      Math.abs(document.activeElement.scrollTop - ${start}) <= 2`);

    // 200% から戻した直後は末尾までスクロール済みの場合がある。
    assert.ok(start > 0);
    // キーで移動し始めた時点ではまだ滑らかなスクロールが続いている。
    await watchScroll();
    await press(client, "ArrowUp", 38);
    await driver.waitFor(`window.__readingScrollEnded && document.activeElement.matches(".markdown-body") &&
      document.activeElement.scrollTop < ${start}`);
    await resize(1500);
    await driver.waitFor("!!document.querySelector('.outline-entry')");
    await verifyNavigation(driver, client, directory, jump);
    await driver.evaluate("window.__e2e.resetSession()");
    await driver.evaluate(`window.__e2e.openArchive(${quoted(archive)})`);
    await driver.evaluate("window.__e2e.openArchiveEntry('guide/index.md')");
    await jump("Details");
    await click(back);
    await returned();
    assert.equal(await driver.evaluate("document.querySelector('.markdown-body').scrollTop"), 0);
  } finally {
    try {
      await driver.evaluate("delete window.__readingScrollEnded");
      await zoom(driver, previousZoom);
      await setPanels(driver, ...previous);
      await client.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      client.close();
    }
  }
}

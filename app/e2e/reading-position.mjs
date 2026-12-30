import assert from "node:assert/strict";
import { copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { evaluatePrint, pointer, press, setPanels } from "./focus-visibility.mjs";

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
function firstLine(driver, offset = null, line = 99) {
  return driver.evaluate(`(() => {
    const root = document.querySelector(".markdown-body");
    const paragraph = root.querySelector('p[data-source-line="${line}"]');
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

export async function verifyReadingLayout(driver, workDir) {
  const file = path.join(workDir, "fixtures", "spacing.md");
  writeFileSync(
    file,
    "段落の途中から続きを読みます。".repeat(70) +
      "\n\n- ## 見出しと `code`\n\n- `inline` と $x^2$\n\n    ~~~js\n    let n = 1;\n    ~~~\n\n" +
      "    |" +
      " 列名 |".repeat(25) +
      "\n    |" +
      "---|".repeat(25) +
      "\n    |" +
      "データ|".repeat(25) +
      "\n\n" +
      "続きの段落です。\n\n".repeat(50)
  );
  const client = await driver.connect();
  const layout = (value) =>
    driver.evaluate(`(async () => {
    const { settingsStore: s } = await import('/src/lib/stores/settings.svelte.ts');
    const previous = {...s.settings.readingLayout};
    s.setReadingLayout(${JSON.stringify(value)});
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return previous;
  })()`);
  const previous = await layout({ lineHeight: 1.75, letterSpacing: 0, maxWidth: 790 });
  const measurements = `(() => {
    const root = document.querySelector('.document-content');
    const p = root.querySelector('p');
    const typography = el => {
      const style = getComputedStyle(el);
      return [style.lineHeight,style.letterSpacing];
    };
    return {
      width:p.getBoundingClientRect().width,
      paragraph:typography(p),
      embedded:['li h2','li h2 code','li p code','li .katex','li pre.shiki code',
        'li .code-copy-button','li .table-scroll-bar','li td'].map(selector=>typography(root.querySelector(selector)))
    };
  })()`;
  try {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1600,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await driver.evaluate("window.__e2e.resetSession()");
    await driver.evaluate(`window.__e2e.openMarkdownFile(${quoted(file)})`);
    await driver.waitFor(
      "!!document.querySelector('.document-content li pre.shiki code') && !!document.querySelector('.document-content li .katex') && !!document.querySelector('.document-content li .table-scroll-bar')"
    );
    const before = await driver.evaluate(measurements);
    const printed = await evaluatePrint(client, measurements);
    await driver.evaluate(`(async () => {
      await new Promise(requestAnimationFrame);
      document.querySelector('.document-content').scrollTop = 200;
      await new Promise(requestAnimationFrame);
    })()`);
    const marker = await firstLine(driver, null, 1);
    assert.ok(marker.i > 0);
    await layout({ lineHeight: 2.1, letterSpacing: 0.12, maxWidth: 640 });
    const actual = await firstLine(driver, marker.i, 1);
    assert.ok(Math.abs(actual.y - marker.y) <= 2);
    const after = await driver.evaluate(measurements);
    assert.ok(after.width < before.width && after.width <= 640);
    assert.ok(actual.lineHeight > marker.lineHeight);
    assert.notEqual(after.paragraph[1], before.paragraph[1]);
    assert.deepEqual(after.embedded, before.embedded);
    assert.deepEqual(await evaluatePrint(client, measurements), printed);
    await verifyReflow(driver, client);
  } finally {
    try {
      await layout(previous);
      await client.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      client.close();
    }
  }
}

// 行頭が折り返しのたびに前の文字へずれないことを、独立に測った最初の文字で確認する。
async function verifyReflow(driver, client) {
  const previous = await zoom(driver, 100);
  const settle = () =>
    driver.evaluate(`(async () => {
    for (let frame = 0; frame < 6; frame++) await new Promise(requestAnimationFrame);
  })()`);
  const resize = (width) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const root = "document.querySelector('.document-content')";
  try {
    await settle();
    const marker = await firstLine(driver, null, 1);
    assert.ok(marker.i > 0);
    const verify = async (step) => {
      await settle();
      const line = await firstLine(driver, marker.i, 1);
      assert.ok(
        Math.abs(line.y - marker.y) <= 2,
        `${step}: ${marker.i} 文字目の高さ ${marker.y} → ${line.y}`
      );
    };
    await resize(580);
    await verify("幅を縮める");
    await press(client, "+", 187, CTRL, "Equal");
    await driver.waitFor(`${root}.style.fontSize === "110%"`);
    await verify("倍率キー");
    await zoom(driver, 200);
    await verify("200%");
    await resize(1200);
    await verify("幅を戻す");
    await pointer(driver, client, 'button[aria-label="表示倍率をリセット"]', "click");
    await driver.waitFor(`${root}.style.fontSize === "100%"`);
    await verify("倍率リセット");
    await press(client, "F6", 117);
    await driver.waitFor(
      "document.activeElement.matches('.document-content p[data-source-line=\"1\"]')"
    );
    const top = await driver.evaluate(`${root}.scrollTop`);
    await press(client, "PageDown", 34);
    await driver.waitFor(`${root}.scrollTop > ${top} + 100`);
  } finally {
    await zoom(driver, previous);
  }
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

// 3-B の評価文書で、履歴の件数と実際に読める行の両方を確かめる。
async function verifySearchHistory(driver, client, jump) {
  const chapter = "一分の幅を持たせる理由";
  const hit = "三角の木片";
  const root = `document.querySelector('.markdown-body')`;
  const top = `${root}.scrollTop`;
  const history = `(async()=>{
    const {historyStore:h}=await import('/src/lib/stores/history.svelte.ts');
    return {number:h.index+1,count:h.entries.length,id:h.current.id,previous:h.entries[h.index-1]?.id};
  })()`;
  const click = (selector) => pointer(driver, client, selector, "click");
  const closed = `!document.querySelector('.find-panel, .markdown-body .search-match-current')`;
  const close = async (button = false) => {
    if (button) await click(".find-controls button:last-child");
    else await press(client, "Escape", 27);
    await driver.waitFor(closed);
    return driver.evaluate(top);
  };
  const find = async (heading, type = false) => {
    await press(client, "f", 70, CTRL, "KeyF");
    await driver.waitFor("document.activeElement.matches('.find-panel input')");
    if (type) await client.send("Input.insertText", { text: hit });
    // 検索結果の選択だけでは移動完了にならない。表示領域内での一致行の中央揃えを待つ。
    await driver.waitFor(`(()=>{
      const root=${root}, mark=root.querySelector('.search-match-current');
      if(mark?.textContent!==${JSON.stringify(hit)}) return false;
      const r=mark.getBoundingClientRect(),b=root.getBoundingClientRect();
      return Math.abs((r.top+r.bottom-b.top-b.bottom)/2)<=2;
    })()`);
    await driver.waitFor(
      `document.querySelector('${back}')?.title.includes(${JSON.stringify(heading)})`
    );
    return driver.evaluate(top);
  };
  const move = async (d, y, button = false) => {
    if (button) await click(d < 0 ? back : forward);
    else await press(client, d < 0 ? "ArrowLeft" : "ArrowRight", d < 0 ? 37 : 39, ALT);
    await driver.waitFor(`${closed} && document.activeElement.matches('.markdown-body') &&
       Math.abs(${top} - ${y})<=2`);
    await driver.waitFor(
      `(async()=>!(await import('/src/lib/stores/history.svelte.ts')).historyStore.request)()`
    );
  };

  // SH-01、SH-07。閉じた後は検索先に残り、前回語での自動移動も別の検索になる。
  await jump("時計を二度写す");
  await jump(chapter);
  const origin = await driver.evaluate(top);
  const before = await driver.evaluate(history);
  const match = await find(chapter, true);
  // 検索欄で再度 Ctrl+F を押すと、同じ欄の語だけを選択する。
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor(`(() => {
    const field = document.activeElement;
    return document.querySelectorAll('.find-panel').length === 1 &&
      field.matches('.find-panel input') && field.value === ${JSON.stringify(hit)} &&
      field.selectionStart === 0 && field.selectionEnd === field.value.length;
  })()`);
  assert.deepEqual(await driver.evaluate(history), before);
  assert.ok(Math.abs((await close()) - match) <= 2);
  // 一連のスモークテストでは、前の文書の訪問で 50 件に達していることがある。
  const after = await driver.evaluate(history);
  assert.equal(after.count, Math.min(before.count + 1, 50));
  assert.equal(after.number, after.count);
  assert.equal(after.previous, before.id);
  assert.notEqual(after.id, before.id);
  await move(-1, origin);
  await move(1, match);

  // SH-03、SH-04、SH-09。既存の「進む」がある検索中に矢印で直接移動する。
  await jump(chapter);
  const base = await driver.evaluate(top);
  await jump("水門の向こう");
  const next = await driver.evaluate(top);
  await jump("写真に残った余白");
  const last = await driver.evaluate(top);
  await move(-1, next);
  await move(-1, base);
  const second = await find(chapter);
  await move(1, next, true);
  await move(-1, second);
  await move(-1, base);
  await move(1, second);
  await move(1, next);
  await move(1, last);
  await move(-1, next);
  await move(-1, second);
  await jump(afternoon);
  assert.equal(await driver.evaluate(`!!document.querySelector('${forward}')`), false);
  await move(-1, second);
  await move(-1, base);

  // SH-02。段落の途中で控えた文字と、閉じてから読み進めた位置を照合する。
  const paragraph = `${root}.querySelector('p[data-source-line="107"]')`;
  await driver.evaluate(
    `${top} += ${paragraph}.getBoundingClientRect().top - ${root}.getBoundingClientRect().top + 14`
  );
  const marker = await firstLine(driver, null, 107);
  assert.ok(marker.i > 0);
  const start = await driver.evaluate(top);
  await find(chapter);
  const stopped = await close(true);
  await driver.evaluate(`${top}+=96`);
  const continued = await driver.evaluate(top);
  assert.ok(continued > stopped);
  await move(-1, start);
  const actual = await firstLine(driver, marker.i, 107);
  assert.ok(actual.y >= 0 && Math.abs(actual.y - marker.y) <= actual.lineHeight);
  await move(1, continued);

  // SH-12。複製先には履歴だけが渡り、戻っても元の本文と検索欄を維持する。
  await jump(afternoon);
  const [headingY] = await driver.evaluate(heights);
  await find(afternoon);
  // 入力欄では分割キーを横取りしない。検索を開いたまま隣のボタンへ移る。
  await press(client, "Tab", 9);
  await press(client, "\\", 220, CTRL, "Backslash");
  await driver.waitFor(`document.querySelectorAll('.markdown-body').length===2 &&
    !!document.querySelector('.pane-active:last-child .markdown-body h2') &&
    !document.querySelector('.pane-active .find-panel') && !!document.querySelector('.find-panel') &&
    document.querySelector('${back}')?.title.includes('${afternoon}')`);
  await click(back);
  await driver.waitFor(`document.activeElement.matches('.pane-active .markdown-body') &&
    Math.abs((${heights})[1]-${headingY})<=3 && (${heights})[0]<0`);
  await press(client, "ArrowLeft", 37, CTRL | ALT);
  await driver.waitFor("!!document.querySelector('.pane-active .find-panel')");
  await driver.evaluate(
    "document.querySelector('.pane-active .markdown-body').focus({preventScroll:true})"
  );
  await press(client, "\\", 220, CTRL | SHIFT, "Backslash");
  await driver.waitFor("document.querySelectorAll('.markdown-body').length===1");
  await close(true);
  await click(back);
  await driver.waitFor(
    `document.activeElement.matches('.markdown-body') && Math.abs((${heights})[0]-${headingY})<=3`
  );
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
    await zoom(driver, 120);
    await jump(photos);
    await driver.waitFor("!!document.querySelector('.mermaid-rendered svg')");
    await verifySearchHistory(driver, client, jump);
    await zoom(driver, 100);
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

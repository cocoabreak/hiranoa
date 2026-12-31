import assert from "node:assert/strict";
import { copyFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { clickPaletteCommand, press, pointer, setPanels } from "./focus-visibility.mjs";

const CTRL = 2,
  SHIFT = 8;
const outline = (title) => `.outline-entry[title="${title}"]`;
const click = (driver, client, selector) => pointer(driver, client, selector, "click");
const zoom = async (driver, percent) =>
  driver.evaluate(`(async()=>{
  const {settingsStore:s}=await import('/src/lib/stores/settings.svelte.ts');
  const previous=s.settings.contentZoom;
  s.setContentZoom(${percent});
  return previous;
})()`);
const viewport = (client, width, height) =>
  client.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    mobile: false,
    deviceScaleFactor: 1,
  });

async function lightbox(driver, client) {
  const diagram = ".mermaid-rendered .lightbox-trigger-button";
  const image = ".lightbox-trigger-wrapper .lightbox-trigger-button";
  const close = "[role=dialog] > button";
  const percent = `document.querySelector(".lightbox .percent")?.textContent`;
  const matrix = `new DOMMatrixReadOnly(getComputedStyle(document.querySelector(".lightbox .stage > div")).transform)`;
  const open = async (selector) => {
    await driver.evaluate(
      `document.querySelector(${JSON.stringify(selector)}).focus({preventScroll:true})`
    );
    await press(client, "Enter", 13);
    await driver.waitFor(`document.activeElement.matches('${close}') && ${percent}==='100%'`);
  };
  const closed = (selector) =>
    driver.waitFor(
      `!document.querySelector(".lightbox") && document.activeElement.matches('${selector}')`
    );
  await driver.click(outline("写真の仕分け"));
  await driver.waitFor(
    `document.querySelector('${diagram}') && document.querySelector('${image}')?.previousElementSibling?.naturalWidth>0`,
    { timeoutMs: 30_000 }
  );
  const previous = await zoom(driver, 150);
  try {
    await open(diagram);
    const svg = ".lightbox [data-hiranoa-screen] > svg";
    assert.equal(
      await driver.evaluate(`(()=>{
      const copy=document.querySelector('${svg}');
      return ["aria-labelledby","aria-describedby"].every(key=>{
        const id=copy.getAttribute(key);
        return id && copy.contains(document.getElementById(id)) && document.querySelectorAll('#'+CSS.escape(id)).length===1;
      });
    })()`),
      true
    );
    await press(client, "+", 107, CTRL, "NumpadAdd");
    await driver.waitFor(`${percent}==='120%'`);
    await press(client, "ArrowRight", 39);
    await driver.waitFor(`Math.abs(${matrix}.e+90)<0.1`);
    await press(client, "=", 187, CTRL, "Equal");
    await press(client, "+", 187, SHIFT, "Equal");
    await driver.waitFor(`${percent}==='173%'`);
    await press(client, "ArrowRight", 39, SHIFT);
    await driver.waitFor(`Math.abs(${matrix}.e+327.6)<0.1`);
    await press(client, "-", 109, CTRL, "NumpadSubtract");
    await driver.waitFor(`${percent}==='144%'`);
    // ネイティブメニューのアクセラレーターはキーとは別の経路で届く。
    await driver.evaluate(
      `window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {event:"menu-action",payload:"search.open"})`
    );
    await press(client, "f", 70, CTRL, "KeyF");
    await press(client, "Tab", 9, CTRL);
    await press(client, "0", 48, CTRL, "Digit0");
    await driver.waitFor(`${matrix}.isIdentity && !document.querySelector(".find-panel")`);
    // 操作バーで押して背景で離すと共通の親に click が届く。
    const point = await driver.evaluate(`(()=>{
      const box=document.querySelector(".lightbox button:has(.lucide-plus)").getBoundingClientRect();
      return {x:box.x+box.width/2,y:box.y+box.height/2};
    })()`);
    for (const [type, x, buttons] of [
      ["mousePressed", point.x, 1],
      ["mouseMoved", 24, 1],
      ["mouseReleased", 24, 0],
    ]) {
      await client.send("Input.dispatchMouseEvent", {
        type,
        x,
        y: point.y,
        button: "left",
        buttons,
        clickCount: 1,
      });
    }
    assert.equal(await driver.evaluate(percent), "100%");
    await press(client, "Escape", 27);
    await closed(diagram);
    assert.equal(await zoom(driver, previous), 150);
    await open(image);
    const controls = ".lightbox [role=group] button";
    for (let i = 6; i >= 0; i--) {
      await press(client, "Tab", 9, SHIFT);
      assert.equal(
        await driver.evaluate(
          `document.activeElement===document.querySelectorAll('${controls}')[${i}]`
        ),
        true
      );
    }
    await press(client, "Tab", 9, SHIFT);
    await driver.waitFor(`document.activeElement.matches('${close}')`);
    await driver.waitFor(`document.querySelector(".lightbox img")?.naturalWidth===128`);
    assert.equal(
      await driver.evaluate(
        `document.querySelector(".lightbox img").getBoundingClientRect().width`
      ),
      128
    );
    await viewport(client, 360, 356);
    await driver.waitFor(`(()=>{
      const bar=document.querySelector(".controls"), box=bar.getBoundingClientRect();
      const stage=document.querySelector(".stage").getBoundingClientRect();
      return bar.firstElementChild.offsetTop<bar.lastElementChild.offsetTop && stage.bottom<=box.top && box.bottom<=innerHeight && box.left>=0 && box.right<=innerWidth;
    })()`);
    const button = (s) => click(driver, client, ".lightbox .controls " + s);
    for (let i = 0; i < 5; i++) await button("button:has(.lucide-plus)");
    await button("button:has(.lucide-arrow-right)");
    await driver.waitFor(`${matrix}.e<0`);
    await button(".fit");
    await driver.waitFor(`${matrix}.isIdentity`);
    await click(driver, client, close);
    await closed(image);
  } finally {
    if (await driver.evaluate('!!document.querySelector(".lightbox")')) await driver.click(close);
    await zoom(driver, previous);
    await viewport(client, 1200, 800);
  }
}

async function outlineFocus(driver, client, open) {
  const reminder = "document.querySelector('[data-heading-reminder]')";
  const follow = async (title, selector = "h2", space = false) => {
    await driver.waitFor(`!!document.querySelector('${outline(title)}')`);
    await driver.evaluate(`document.querySelector('${outline(title)}').focus()`);
    if (space) await press(client, " ", 32, 0, "Space");
    else await press(client, "Enter", 13);
    await driver.waitFor(`document.activeElement.matches('.markdown-body ${selector}') &&
      document.activeElement.textContent.includes(${JSON.stringify(title)}) &&
      document.activeElement.tabIndex===-1`);
  };
  // 移動中の見出しを通過した後も、目次と本文の現在地が一致する。
  await follow("岸辺の記録");
  const body = "document.querySelector('.document-content')";
  const from = await driver.evaluate(`${body}.scrollTop`);
  const target = "午後の読み合わせ";
  await driver.evaluate(`document.querySelector('${outline(target)}').focus()`);
  await press(client, "Enter", 13);
  // 到着を待ってから F6 を押すと、移動途中のセルに残る回帰を検出できない。
  await driver.evaluate(`window.addEventListener("keydown", event => {
    const heading = [...${body}.querySelectorAll("h2")].find(h => h.textContent === "${target}");
    window.__beforeHeading = event.key === "F6" &&
      heading.getBoundingClientRect().top >= ${body}.getBoundingClientRect().bottom;
  }, { once: true, capture: true })`);
  await driver.waitFor(`${body}.scrollTop > ${from}`, { intervalMs: 10 });
  await press(client, "F6", 117);
  assert.equal(await driver.evaluate("window.__beforeHeading"), true);
  await driver.evaluate("delete window.__beforeHeading");
  const marked = `${body}.hasAttribute('data-reading-focus') && (
    matchMedia('(forced-colors: active)').matches
      ? getComputedStyle(${body}).outlineStyle === 'solid'
      : getComputedStyle(${body}).backgroundImage.includes('linear-gradient'))`;
  const onHeading = `document.activeElement.matches('.markdown-body h2') &&
    document.activeElement.textContent === '${target}' &&
    getComputedStyle(document.activeElement).outlineStyle === 'solid' &&
    getComputedStyle(document.activeElement).outlineWidth === '3px' &&
    getComputedStyle(document.activeElement).outlineOffset === '3px' && ${marked}`;
  assert.equal(await driver.evaluate(onHeading), true);
  // 拡大時に、次の描画で見出しだけが画面外に流れることがあった。
  await driver.evaluate(
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
  );
  assert.equal(
    await driver.evaluate(`${onHeading} &&
      document.activeElement.getBoundingClientRect().top >= ${body}.getBoundingClientRect().top &&
      document.activeElement.getBoundingClientRect().bottom <= ${body}.getBoundingClientRect().bottom`),
    true
  );
  const to = await driver.evaluate(`${body}.scrollTop`);
  await press(client, "F6", 117);
  assert.equal(await driver.evaluate(`${reminder}.textContent`), "");
  // 復元位置が安定して履歴が確定するまで「進む」は使えない。
  const forward = "document.querySelector('#nav-forward-detail')";
  await press(client, "ArrowLeft", 37, 1);
  await driver.waitFor(`!!${forward} && Math.abs(${body}.scrollTop - ${from}) < 2`);
  await press(client, "ArrowRight", 39, 1);
  await driver.waitFor(`!${forward} && Math.abs(${body}.scrollTop - ${to}) < 2`);
  await follow("午後の読み合わせ");
  await follow("午後の読み合わせ");
  assert.equal(
    await driver.evaluate('document.querySelector(".outline-entry[aria-current]")?.title'),
    "午後の読み合わせ"
  );
  // 到着後の F6 でも、見出しを選び直したり本文の大きさを変えたりしない。
  const layout = () =>
    driver.evaluate(`[${body}.scrollTop, ${body}.clientWidth,
    ${body}.clientHeight, ${body}.scrollWidth, ${body}.scrollHeight]`);
  const before = await layout();
  assert.equal(await driver.evaluate(`${reminder}.textContent`), "");
  await press(client, "F6", 117);
  await driver.waitFor(`${reminder}.textContent === '${target}' &&
    ${reminder}.lang === 'ja' && ${reminder}.getAttribute('role') === 'status' &&
    ${reminder}.getAttribute('aria-atomic') === 'true' &&
    document.activeElement.nextElementSibling?.textContent.startsWith('午後二時、湖の東側')`);
  assert.ok(await driver.evaluate(onHeading));
  assert.deepEqual(await layout(), before);
  await press(client, "PageDown", 34);
  await driver.waitFor(`document.activeElement.getBoundingClientRect().bottom <
    ${body}.getBoundingClientRect().top`);
  assert.equal(await driver.evaluate(`${reminder}.textContent`), "");
  assert.ok(await driver.evaluate(onHeading));
  await driver.evaluate(`document.querySelector('${outline(target)}').focus()`);
  assert.ok(await driver.evaluate(`!${body}.hasAttribute('data-reading-focus')`));
  await viewport(client, 600, 680);
  await driver.waitFor("!document.querySelector('.outline-entry')");
  await press(client, "j", 74, CTRL, "KeyJ");
  await follow("写真の仕分け");
  await driver.waitFor("!document.querySelector('#toc-drawer')");
  await press(client, "F6", 117);
  await driver.waitFor(`${reminder}.textContent === '写真の仕分け'`);
  await press(client, "j", 74, CTRL, "KeyJ");
  await driver.waitFor("!!document.querySelector('#toc-drawer .outline-entry')");
  await press(client, "Escape", 27);
  await driver.waitFor(
    'document.activeElement.matches(".markdown-body h2") && document.activeElement.textContent==="写真の仕分け"'
  );
  await viewport(client, 1200, 800);
  const source =
    "🌿\n\n# 観察\n\n<details><summary>外側</summary><details><summary>内側</summary><h2>鳥の記録</h2></details></details>\n\n<h2 hidden>非表示</h2>\n\n## 付録\n";
  await open("folds.md", source);
  // 文書全体が見えている場合も、パレットへ移る前に選んだ末尾の見出しを保つ。
  await follow("付録");
  await clickPaletteCommand(driver, client, "view.focusDocument");
  await driver.waitFor(`document.activeElement.matches('.markdown-body h2') &&
    document.activeElement.textContent === '付録' && ${marked}`);
  assert.equal(await driver.evaluate(`${reminder}.textContent`), "");
  await follow("鳥の記録", "h2", true);
  assert.equal(
    await driver.evaluate("document.querySelectorAll('.markdown-body details[open]').length"),
    2
  );
  await driver.evaluate(`document.querySelector('${outline("非表示")}').focus()`);
  await press(client, "Enter", 13);
  await driver.waitFor(
    `document.activeElement.matches('${outline("非表示")}') && document.querySelector('.outline-entry[aria-current]')?.title==='鳥の記録'`
  );
  await driver.click("footer button[aria-pressed]");
  await driver.waitFor("!!document.querySelector('[data-source-content]')");
  await follow("付録", ".source-heading-anchor");
  assert.equal(
    await driver.evaluate("document.querySelector('[data-source-content]').textContent"),
    source
  );
  await driver.click("footer button[aria-pressed]");
  await driver.waitFor("!!document.querySelector('.markdown-body h2')");
}

async function searchSpeech(driver, client) {
  const input = ".find-panel input";
  const status = 'document.querySelector(".find-panel [role=status]")?.textContent';
  const expectMessage = (message) => driver.waitFor(`${status}===${JSON.stringify(message)}`);
  const query = async (text, message) => {
    await driver.evaluate(`(()=>{
      const input=document.querySelector('${input}');
      input.focus();
      input.value=${JSON.stringify(text)};
      input.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    await expectMessage(message);
    assert.equal(await driver.evaluate(`document.activeElement.matches('${input}')`), true);
  };
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor(`document.activeElement.matches('${input}')`);
  assert.equal(await driver.evaluate(status), "");
  const first = "2件のうち、1件目";
  await query("朝の光が水面", first);
  for (const locale of ["en", "ja"]) {
    await language(driver, locale);
    assert.deepEqual(
      await driver.evaluate(`[
        document.documentElement.lang,
        document.querySelector(".find-panel [role=status]").lang,
        document.activeElement.matches('${input}'),
        ${status}
      ]`),
      [locale, locale, true, ""]
    );
    if (locale === "en") await query("朝の光が水", "Match 1 of 2");
  }
  await query("朝の光が水面", first);
  await press(client, "Enter", 13);
  await expectMessage("2件のうち、2件目");
  await press(client, "Enter", 13, SHIFT);
  await expectMessage(first);
  await click(driver, client, ".find-panel button:has(.lucide-arrow-down)");
  await expectMessage("2件のうち、2件目");
  await click(driver, client, ".find-panel button:has(.lucide-arrow-up)");
  await expectMessage(first);
  await query("book.png", "本文に一致なし。原文に1件あります");
  assert.equal(await driver.evaluate('document.querySelector(".result-row[aria-current]")'), null);
  await click(driver, client, ".find-panel .result-row");
  await expectMessage("原文の57ぎょうめ。本文に一致なし");
  const sign = 'document.querySelector(".find-panel .result-row[aria-current] .current-indicator")';
  assert.equal(await driver.evaluate(`${sign}?.innerText`), "▶");
  await press(client, "Escape", 27);
  await driver.click("footer button[aria-pressed]");
  await driver.waitFor("!!document.querySelector('[data-source-content]')");
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor(
    `document.activeElement.matches('${input}') && ${sign}?.nextElementSibling.innerText === "57行"`
  );
  assert.equal(await driver.evaluate(status), "");
  await press(client, "Escape", 27);
  await driver.waitFor("!document.querySelector('[data-source-content] mark')");
  await driver.click("footer button[aria-pressed]");
  await driver.waitFor("!!document.querySelector('.markdown-body h2')");
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor(`document.activeElement.matches('${input}')`);
  await query("小さな入江", first);
  assert.equal(
    await driver.evaluate("document.querySelectorAll('.find-panel .result-row').length"),
    2
  );
  await click(driver, client, ".find-panel .result-row:nth-child(2)");
  await expectMessage("2件のうち、2件目");
  await driver.waitFor(
    `document.querySelector('.markdown-body tr[data-source-line="69"] .search-match-current')?.textContent==='小さな入江'`
  );
  await query("zzz", "一致する箇所はありません");
  assert.deepEqual(
    await driver.evaluate(
      `[...document.querySelectorAll(".find-panel [aria-live], .find-panel [role=status]")].map(s=>s.getAttribute("aria-atomic"))`
    ),
    ["true"]
  );
  await driver.click(".find-panel [aria-pressed]");
  await query("[", "正規表現が正しくありません");
  await driver.click(".find-panel [aria-pressed]");
  await query("朝の光が水面", first);
  await press(client, "Escape", 27);
  await driver.waitFor("!document.querySelector('.find-panel')");
}

async function sourceSearchSpeech(driver, client, open) {
  // 表の 69 行目は本文と一致する。原文だけの通知は同じ行番号のリンク先で別に確認する。
  await open(
    "source-only-hit.md",
    [
      "# 原文だけの一致",
      "",
      "小さな入江",
      ...Array(65).fill(""),
      "[参照](#小さな入江)",
      "",
      "小さな入江",
    ].join("\n")
  );
  await driver.waitFor(
    "document.querySelector('.markdown-body h1')?.textContent==='原文だけの一致'"
  );
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor("document.activeElement.matches('.find-panel input')");
  await press(client, "a", 65, CTRL, "KeyA");
  await client.send("Input.insertText", { text: "小さな入江" });
  const status = 'document.querySelector(".find-panel [role=status]")?.textContent';
  await driver.waitFor(`${status}==="2件のうち、1件目"`);
  assert.equal(
    await driver.evaluate("document.querySelectorAll('.find-panel .result-row').length"),
    3
  );
  await click(driver, client, ".find-panel .result-row:nth-child(2)");
  await driver.waitFor(`${status}==="原文の69ぎょうめ。本文は2件のうち、2件目"`);
  assert.deepEqual(
    await driver.evaluate(`[...document.querySelectorAll(".find-panel .result-row")].map(row =>
      [row.matches("[aria-current=true]"), row.querySelector(".current-indicator").innerText])`),
    [
      [false, ""],
      [true, "▶"],
      [false, ""],
    ]
  );
  await click(driver, client, ".find-controls button:last-child");
  await driver.waitFor("!document.querySelector('.find-panel')");
}

async function zoomDuringOutlineJump(driver, client, open) {
  const previous = await zoom(driver, 100);
  const title = "夕方の観察";
  const body = "document.querySelector('.document-content')";
  const heading = `${body}.querySelector("h2")`;
  const plus = 'button[aria-label="表示を拡大"]';
  const paragraph = "水深と桟橋の高さを記録する。".repeat(8) + "\n\n";
  try {
    await open(
      "outline-zoom.md",
      `# 水位\n\n${paragraph.repeat(64)}## ${title}\n\n${paragraph.repeat(16)}`
    );
    await driver.waitFor(
      `!!document.querySelector('${outline(title)}') && ${body}.scrollTop === 0`
    );
    // 拡大を押した時点で移動中だったことを確かめる。到着後だけでは回帰を検出できない。
    await driver.evaluate(`document.querySelector('${plus}').addEventListener('click', () => {
      window.__zoomInTransit = ${body}.scrollTop > 0 &&
        ${heading}.getBoundingClientRect().top > ${body}.getBoundingClientRect().bottom;
    }, { once: true, capture: true })`);
    await click(driver, client, outline(title));
    await driver.waitFor(`${body}.scrollTop > 0`, { intervalMs: 10 });
    await click(driver, client, plus);
    assert.equal(await driver.evaluate("window.__zoomInTransit"), true);
    await click(driver, client, plus);
    await driver.waitFor(`${body}.style.fontSize === "120%"`);
    await driver.evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    );
    assert.equal(await driver.evaluate(`document.activeElement.matches('${plus}')`), true);
    assert.equal(
      await driver.evaluate(`Math.abs(${heading}.getBoundingClientRect().top -
      ${body}.getBoundingClientRect().top - parseFloat(getComputedStyle(${heading}).scrollMarginTop))
      <= parseFloat(getComputedStyle(${body}).lineHeight)`),
      true
    );
    await press(client, "F6", 117);
    await driver.waitFor(
      `document.activeElement === ${heading} && ${body}.hasAttribute('data-reading-focus')`
    );
    const top = await driver.evaluate(`${body}.scrollTop`);
    await press(client, "PageDown", 34);
    await driver.waitFor(`${body}.scrollTop > ${top} + ${body}.clientHeight / 2`);
  } finally {
    await driver.evaluate("delete window.__zoomInTransit");
    await zoom(driver, previous);
  }
}

async function splitHeadingReminder(driver, client, open) {
  await language(driver, "en");
  await viewport(client, 1480, 800);
  await press(client, "\\", 220, CTRL, "Backslash");
  await driver.waitFor("!!document.querySelector('.pane-active:last-child .markdown-body h1')");
  await open("review.md", "# Notes\n\n## Afternoon **review**\n\nThe group met at two.");
  await driver.waitFor(`!!document.querySelector('${outline("Afternoon review")}')`);
  await driver.evaluate(`document.querySelector('${outline("Afternoon review")}').focus()`);
  await press(client, "Enter", 13);
  await driver.waitFor("document.activeElement.matches('.pane-active .markdown-body h2')");
  await press(client, "F6", 117);
  await driver.waitFor(`document.querySelector('.pane-active [data-heading-reminder][lang=en]')?.textContent === 'Right pane, Afternoon review' &&
    document.querySelector('.viewer-pane:first-child [data-heading-reminder]')?.textContent === '' &&
    document.activeElement.nextElementSibling?.textContent === 'The group met at two.'`);
  await language(driver, "ja");
  await driver.waitFor(
    "document.querySelector('.pane-active [data-heading-reminder][lang=ja]')?.textContent === ''"
  );
  await driver.evaluate(`document.querySelector('${outline("Afternoon review")}').focus()`);
  await press(client, "Enter", 13);
  await driver.waitFor("document.activeElement.matches('.pane-active .markdown-body h2')");
  await press(client, "F6", 117);
  await driver.waitFor(
    "document.querySelector('.pane-active [data-heading-reminder]')?.textContent === '右ペイン、Afternoon review'"
  );
  await press(client, "Tab", 9, CTRL);
  await driver.waitFor(`document.querySelector('.pane-active [data-tab-status]')?.textContent.includes('source-only-hit.md') &&
    document.querySelector('.pane-active [data-heading-reminder]')?.textContent === ''`);
}

export function language(driver, locale) {
  return driver.evaluate(`(async()=>{
    const {settingsStore:s}=await import('/src/lib/stores/settings.svelte.ts');
    const previous=s.settings.language;
    s.setLanguage(${JSON.stringify(locale)});
    return previous;
  })()`);
}

export async function verifyAccessibleReading(driver, workDir) {
  await driver.evaluate("window.__e2e.resetSession()");
  const client = await driver.connect();
  const previous = await setPanels(driver, false, true, "toc");
  const previousLanguage = await language(driver, "ja");
  const dir = path.join(workDir, "fixtures");
  const open = async (name, text) => {
    const file = path.join(dir, name);
    if (text !== undefined) writeFileSync(file, text);
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
  };
  try {
    await viewport(client, 1200, 800);
    for (const name of ["field-notes.md", "book.png"])
      copyFileSync(
        new URL(`../../docs/accessibility/stage-c/${name}`, import.meta.url),
        path.join(dir, name)
      );
    await open("field-notes.md");
    await driver.waitFor(`!!document.querySelector('${outline("写真の仕分け")}')`);
    await lightbox(driver, client);
    assert.equal(await driver.evaluate("document.documentElement.lang"), "ja");
    await searchSpeech(driver, client);
    await outlineFocus(driver, client, open);
    await zoomDuringOutlineJump(driver, client, open);
    await sourceSearchSpeech(driver, client, open);
    await splitHeadingReminder(driver, client, open);
  } finally {
    await client.send("Emulation.clearDeviceMetricsOverride");
    client.close();
    await driver.evaluate("window.__e2e.resetSession()");
    await setPanels(driver, ...previous);
    await language(driver, previousLanguage);
  }
}

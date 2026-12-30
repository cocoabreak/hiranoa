import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { language } from "./accessible-reading.mjs";
import { contrast } from "./color-visibility.mjs";
import {
  clickPaletteCommand,
  evaluatePrint,
  pointer,
  press,
  setPanels,
} from "./focus-visibility.mjs";

const CTRL = 2;
const ALT = 1;
const SHIFT = 8;
const root = "document.querySelector('.document-content')";
const active = "document.activeElement";
const input = ".find-panel input";
const hit = "船着き場";
const paragraph = `${active}.matches('.document-content p') && ${active}.textContent.includes('${hit}')`;
const centeredMatch = (text) => `(() => {
  const body = ${root}, match = body.querySelector('.search-match-current');
  if (match?.textContent !== '${text}') return false;
  const r = match.getBoundingClientRect(), b = body.getBoundingClientRect();
  return Math.abs(r.top + r.bottom - b.top - b.bottom) < 4;
})()`;

const dialog = '[role="dialog"][aria-labelledby="settings-dialog-title"]';

async function openSettings(driver, client) {
  await press(client, ",", 188, CTRL, "Comma");
  await driver.waitFor(`!!${active}.closest('${dialog}')`);
  return driver.evaluate(
    `document.querySelectorAll('${dialog} :is(summary, button, input, select, textarea, [tabindex])').length`
  );
}

async function verifyCodeTheme(driver, client, limit, lineLabel) {
  const theme = `${active}.matches("select:has(option[value='github-dark-high-contrast'])")`;
  for (let i = 0; i < limit && !(await driver.evaluate(theme)); i++) {
    await press(client, "Tab", 9);
  }
  assert.ok(await driver.evaluate(theme), "コードのテーマにキーで移動できる");
  const hint = await driver.evaluate(`(() => {
    const el = document.activeElement;
    const help = document.getElementById(el.getAttribute("aria-describedby"));
    const box = help.getBoundingClientRect();
    const view = el.closest("main").getBoundingClientRect();
    const style = getComputedStyle(help);
    return {
      visible: box.height > 0 && box.top >= view.top && box.bottom <= view.bottom &&
        box.left >= view.left && box.right <= view.right && help.scrollWidth <= help.clientWidth,
      color: style.color, background: style.backgroundColor,
      forced: matchMedia("(forced-colors: active)").matches,
    };
  })()`);
  assert.ok(hint.visible, "選択欄にフォーカスしたとき案内まで見える");
  if (!hint.forced) assert.ok(contrast(hint.color, hint.background) >= 4.5);
  await press(client, "Tab", 9);
  assert.ok(
    await driver.evaluate(`${active}.matches('input[type=checkbox]') &&
      ${active}.labels[0].textContent.includes(${JSON.stringify(lineLabel)})`),
    "案内で停止せず行番号へ進める"
  );
  await press(client, "Tab", 9, SHIFT);
  assert.ok(await driver.evaluate(theme));
}

async function verifyCodeAppearanceReturn(driver, client, paragraphTop) {
  const theme = "select:has(option[value='dark-plus'])";
  const select = async () => {
    await openSettings(driver, client);
    await driver.evaluate(`document.querySelector("${theme}").focus()`);
    return driver.evaluate(`${active}.selectedIndex`);
  };
  const original = await select();
  const change = async (index) => {
    await press(client, index === 0 ? "Home" : "End", index === 0 ? 36 : 35);
    await driver.waitFor(`${root}.querySelector('pre.shiki') && ${active}.matches("${theme}") &&
      ${active}.selectedIndex === ${index} && !${root}.hasAttribute('data-reading-focus')`);
  };
  const close = async (target, top) => {
    await press(client, "Escape", 27);
    await driver.waitFor(`!document.querySelector('${dialog}') && ${target} &&
      ${root}.hasAttribute('data-reading-focus') && getComputedStyle(${active}).outlineStyle === 'solid'`);
    assert.equal(await driver.evaluate(`${root}.scrollTop`), top);
  };
  const toggleLines = async (immediate = false) => {
    await driver.evaluate(`window.__lineOrigin = ${active}; true`);
    await select();
    await press(client, "Tab", 9);
    assert.ok(await driver.evaluate(`${active}.matches('input[type=checkbox]')`));
    const enabled = !(await driver.evaluate(`${active}.checked`));
    await press(client, " ", 32, 0, "Space");
    if (immediate) {
      await press(client, "Escape", 27);
      await press(client, "PageDown", 34);
      await driver.waitFor(
        `${root}.querySelector('pre.shiki')?.classList.contains('line-numbers') === ${enabled}`
      );
      return;
    }
    await driver.waitFor(`${active}.closest('${dialog}') && ${active}.checked === ${enabled} &&
      ${root}.querySelector('pre.shiki')?.classList.contains('line-numbers') === ${enabled} &&
      !${root}.hasAttribute('data-reading-focus')`);
  };
  const searchAndClose = async (text, target) => {
    await press(client, "f", 70, CTRL, "KeyF");
    await driver.waitFor(`${active}.matches('${input}')`);
    await client.send("Input.insertText", { text });
    await driver.waitFor(centeredMatch(text));
    await press(client, "Escape", 27);
    await driver.waitFor(target);
    return driver.evaluate(`${root}.scrollTop`);
  };
  const last = await driver.evaluate(`${active}.options.length - 1`);
  await change(original === last ? 0 : last);
  await close(paragraph, paragraphTop);
  await pageDown(driver, client, paragraphTop);

  const code = `${active}.matches('.document-content pre.shiki') && ${active}.textContent.includes('waterLevel')`;
  const top = await searchAndClose("waterLevel", code);
  await select();
  await change(original === last ? last : 0);
  if (original !== last) for (let i = 0; i < original; i++) await press(client, "ArrowDown", 40);
  await close(code, top);

  // 行番号だけならコード・段落の同じ要素に戻り、描画完了を待たずにページを送れる。
  await toggleLines();
  await close(code, top);
  assert.ok(await driver.evaluate(`window.__lineOrigin === ${active}`));
  const restored = await searchAndClose(hit, paragraph);
  await watchPageDown(driver);
  await toggleLines(true);
  await driver.waitFor(`window.__readingScrollEnded && ${root}.scrollTop > ${restored}`);
  assert.ok(
    await driver.evaluate(`window.__lineOrigin === ${active} && ${paragraph} &&
    ${root}.hasAttribute('data-reading-focus') && getComputedStyle(${active}).outlineStyle === 'solid'`)
  );
  await driver.evaluate("delete window.__lineOrigin");
}

async function watchPageDown(driver) {
  await driver.evaluate(`(() => {
    window.__readingScrollEnded = false;
    ${root}.addEventListener("scrollend", () => { window.__readingScrollEnded = true; }, {once: true});
  })()`);
}

async function pageDown(driver, client, top) {
  await watchPageDown(driver);
  await press(client, "PageDown", 34);
  await driver.waitFor(`window.__readingScrollEnded && ${root}.scrollTop > ${top}`);
}

async function verifyReadingPreferences(driver, client, top) {
  const summary = `${active}.matches('summary') && ${active}.textContent.trim() === '本文の読みやすさ'`;
  const checkRing = async () => {
    assert.ok(
      await driver.evaluate(`${summary} && ${active}.matches(':focus-visible')`),
      "本文の読みやすさにキーボードフォーカスがある"
    );
    const { outline, width, color, background, forced, fits } = await driver.evaluate(`(() => {
      const el = document.activeElement, style = getComputedStyle(el);
      const rect = el.getBoundingClientRect(), main = el.closest('main');
      const view = main.getBoundingClientRect();
      const edge = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return {
        outline: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor,
        background: getComputedStyle(el.closest('${dialog}')).backgroundColor,
        forced: matchMedia('(forced-colors: active)').matches,
        fits: rect.top - edge >= view.top && rect.bottom + edge <= view.top + main.clientHeight &&
          rect.left - edge >= view.left && rect.right + edge <= view.left + main.clientWidth
      };
    })()`);
    if (!forced) {
      assert.ok(contrast(color, background) >= 3, `設定見出しの枠: ${color} / ${background}`);
    }
    assert.deepEqual([outline, width], ["solid", "2px"]);
    assert.ok(fits, "設定見出しの枠がスクロール領域に収まる");
  };
  for (const firstOpen of [true, false]) {
    // 初期位置から Tab で到達できることも検査する。ダイアログの外には出ない。
    const limit = await openSettings(driver, client);
    for (let i = 0; i < limit && !(await driver.evaluate(summary)); i++) {
      await press(client, "Tab", 9);
      assert.ok(await driver.evaluate(`!!${active}.closest('${dialog}')`));
    }
    await checkRing();
    assert.ok(await driver.evaluate(`${active}.closest('details').open`), "設定を開くたびに展開");
    assert.equal(
      await driver.evaluate(
        `[...${active}.closest('details').querySelectorAll('select')].filter(field => field.getClientRects().length).length`
      ),
      3,
      "行間・文字間隔・本文幅の上限を表示"
    );
    if (firstOpen) {
      await press(client, "Tab", 9);
      assert.ok(
        await driver.evaluate(`${active}.matches("select") &&
        getComputedStyle(${active}.closest('details').querySelector('summary')).outlineStyle === 'none'`),
        "設定項目に移ると見出しの枠が消える"
      );
      await press(client, "Tab", 9, SHIFT);
      await checkRing();
      await press(client, "Enter", 13);
      await driver.waitFor(`${summary} && !${active}.closest('details').open`);
      await checkRing();
      await press(client, "F6", 117);
      assert.ok(await driver.evaluate(summary), "設定の背後へ移動しない");
    } else {
      await verifyCodeTheme(driver, client, limit, "行番号を表示");
      // 元の配色を選び直しても、開いたときの段落は既に差し替わっている。
      const first = (await driver.evaluate(`${active}.selectedIndex`)) === 0;
      await press(client, first ? "ArrowDown" : "ArrowUp", first ? 40 : 38);
      await press(client, first ? "ArrowUp" : "ArrowDown", first ? 38 : 40);
    }
    await press(client, "Escape", 27);
    await driver.waitFor(`!document.querySelector('${dialog}') && ${paragraph}`);
    assert.equal(await driver.evaluate(`${root}.scrollTop`), top);
  }
}

export async function verifyDocumentFocus(driver, workDir) {
  await driver.evaluate("window.__e2e.resetSession()");
  const client = await driver.connect();
  const previous = await setPanels(driver, false, true, "notes");
  const resize = (width, height = 800) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const focus = () => press(client, "F6", 117);
  const find = async () => {
    await press(client, "f", 70, CTRL, "KeyF");
    await driver.waitFor(`${active}.matches('${input}')`);
  };
  const centered = centeredMatch(hit);
  try {
    await resize(1250);
    const file = path.join(workDir, "fixtures", "focus.md");
    writeFileSync(
      file,
      "# 港\n\n[案内](#港)\n\n" +
        "前の段落。\n\n".repeat(35) +
        `記録。**${hit}**を確認。\n\n[次の案内](#港)\n\n` +
        "後の段落。\n\n".repeat(20) +
        "```js\nconst waterLevel = 1;\n```\n\n" +
        "後の段落。\n\n".repeat(15) +
        "<input data-document-search>\n\n<textarea>本文の欄</textarea>"
    );
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
    await driver.waitFor(
      `${root}.querySelector('strong') && document.querySelector('.annotations')`
    );
    await find();
    await client.send("Input.insertText", { text: hit });
    await driver.waitFor(centered);
    const top = await driver.evaluate(`${root}.scrollTop`);
    assert.ok(top > 0);
    await focus();
    await driver.waitFor(`${paragraph} && ${centered} &&
      getComputedStyle(${active}).outlineWidth === '3px' &&
      document.querySelector('${input}').value === '${hit}'`);
    await press(client, "Tab", 9);
    await driver.waitFor(`${active}.matches('a') && ${active}.textContent === '次の案内'`);
    assert.equal(await driver.evaluate(`${root}.scrollTop`), top);
    assert.equal(await driver.evaluate(`${root}.querySelector("p[tabindex]")`), null);
    // 画面外にある本文内の入力欄からは検索を閉じず、フォーカスも奪わない。
    for (const [field, key, code] of [
      ["input", "F6", 117],
      ["textarea", "Escape", 27],
    ]) {
      await driver.evaluate(`${root}.querySelector('${field}').focus({preventScroll:true})`);
      await press(client, key, code);
      assert.ok(
        await driver.evaluate(
          `${active}.matches('.document-content ${field}') && document.querySelector('.find-panel') !== null`
        )
      );
    }
    await driver.evaluate(`document.querySelector('${input}').focus()`);
    await find();
    await press(client, "Escape", 27);
    await driver.waitFor(
      `${paragraph} && !document.querySelector('.find-panel,.search-match-current')`
    );
    assert.equal(await driver.evaluate(`${root}.scrollTop`), top);
    await press(client, "ArrowLeft", 37, ALT);
    await driver.waitFor(`${active} === ${root} && ${root}.scrollTop === 0`);

    // 同一ターンの検索結果移動を予約した直後に本文へ移ったら、後からスクロールしない。
    await find();
    await driver.waitFor(centered);
    await driver.evaluate(`(async () => {
      ${root}.scrollTop = 0;
      const field = ${active};
      const pressKey = key => field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      pressKey("Enter");
      await Promise.resolve();
      pressKey("F6");
      // 遅延した移動開始を過ぎてもフォーカスと位置が一致することを検証する。
      await new Promise(resolve => setTimeout(resolve, 250));
    })()`);
    await driver.waitFor(`${active}.matches('.document-content h1')`);
    assert.equal(await driver.evaluate(`${root}.scrollTop`), 0);
    await press(client, "Escape", 27);
    await driver.waitFor("!document.querySelector('.find-panel')");
    assert.equal(await driver.evaluate(`${root}.scrollTop`), 0);

    await find();
    await driver.waitFor(centered);
    await pointer(driver, client, ".find-controls button:last-child", "click");
    await driver.waitFor(`${paragraph} && !document.querySelector('.find-panel')`);
    assert.equal(await driver.evaluate(`getComputedStyle(${active}).outlineWidth`), "3px");
    await pageDown(driver, client, top);

    // 注釈一覧で続けて選べる状態を保ち、明示的に戻ったときだけ引用段落へ移す。
    await driver.evaluate(`(() => {
      const strong = ${root}.querySelector('strong');
      strong.scrollIntoView({block: 'center'});
      const range = document.createRange();
      range.selectNodeContents(strong);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    })()`);
    const color = "[data-annotation-toolbar] [data-pick=yellow]";
    await driver.waitFor(`document.querySelector('${color}')`);
    await driver.click(color);
    await driver.waitFor("document.querySelector('.annotations button q')");
    await driver.evaluate(
      `${root}.scrollTop = 0; document.querySelector('.annotations button q').parentElement.focus()`
    );
    await press(client, "Enter", 13);
    await driver.waitFor(`${active}.matches('.annotations button') && ${root}.scrollTop > 0`);
    const quoted = await driver.evaluate(`${root}.scrollTop`);
    await focus();
    await driver.waitFor(`${paragraph} && document.querySelector('.annotations')`);
    assert.equal(await driver.evaluate(`${root}.scrollTop`), quoted);
    await driver.click(".annotations [data-edit]");
    await driver.evaluate("document.querySelector('.annotations textarea').focus()");
    await client.send("Input.insertText", { text: "編集中" });
    await focus();
    assert.ok(
      await driver.evaluate(`${active}.matches('textarea') && ${active}.value === '編集中'`)
    );
    await driver.click(".annotations [data-save]");
    await driver.waitFor("!document.querySelector('.annotations textarea')");

    // コマンドパレットからポインターで選んでも起動元へ戻らず、同じ段落に枠を付ける。
    await clickPaletteCommand(driver, client, "view.focusDocument");
    await driver.waitFor(`${paragraph} && !document.querySelector('#picker-results')`);
    assert.equal(await driver.evaluate(`getComputedStyle(${active}).outlineWidth`), "3px");
    assert.equal(await driver.evaluate(`${root}.scrollTop`), quoted);
    await verifyReadingPreferences(driver, client, quoted);
    await verifyCodeAppearanceReturn(driver, client, quoted);

    // 一時パネルを閉じる。画面外の引用には戻らない。
    await resize(580);
    await driver.waitFor("!document.querySelector('.annotations')");
    await driver.evaluate(`${root}.scrollTop = 0`);
    for (const [key, code] of [
      ["b", 66],
      ["j", 74],
    ]) {
      await press(client, key, code, CTRL, "Key" + key.toUpperCase());
      await driver.waitFor(`${active}.closest('[role=dialog]')`);
      await focus();
      await driver.waitFor(
        `${active}.matches('.document-content h1') && !document.querySelector('[role=dialog]')`
      );
      assert.equal(await driver.evaluate(`${root}.scrollTop`), 0);
    }

    await resize(1250);
    await setPanels(driver, false, true, "notes");
    await verifyDeletedAnnotation(driver, client);
    // パレットを閉じてフォーカスが戻った後も、画面用の枠は印刷しない。
    await press(client, "p", 80, CTRL | SHIFT, "KeyP");
    await driver.waitFor(`${active}.matches('input[aria-controls=picker-results]')`);
    await press(client, "Escape", 27);
    await driver.waitFor(`${active}.matches('.pane-active h1') &&
      getComputedStyle(${active}).outlineStyle === 'solid'`);
    const printed = await evaluatePrint(
      client,
      `[${active}.matches('.pane-active h1'), getComputedStyle(${active}).outlineStyle,
        getComputedStyle(${active}.closest('.document-content')).backgroundImage]`
    );
    assert.deepEqual(printed, [true, "none", "none"]);

    // 英語では案内と背景名が折り返し、選択欄だけが見えて説明が隠れやすい。
    const previousLanguage = await language(driver, "en");
    try {
      await resize(320, 640);
      await driver.waitFor(
        "innerWidth === 320 && innerHeight === 640 && document.documentElement.lang === 'en'"
      );
      const limit = await openSettings(driver, client);
      await verifyCodeTheme(driver, client, limit, "Show line numbers");
      await press(client, "Escape", 27);
      await driver.waitFor(`!document.querySelector('${dialog}')`);
    } finally {
      await language(driver, previousLanguage);
    }
  } finally {
    try {
      await driver.evaluate("window.__e2e.resetSession()");
      await client.send("Emulation.clearDeviceMetricsOverride");
      await setPanels(driver, ...previous);
    } finally {
      client.close();
    }
  }
}

async function verifyDeletedAnnotation(driver, client) {
  await press(client, "\\", 220, CTRL, "Backslash");
  await driver.waitFor(
    "document.querySelectorAll('.document-content h1').length === 2 && document.querySelector('.annotations [data-edit]')"
  );
  await driver.click(".annotations [data-edit]");
  await driver.waitFor("document.querySelector('.annotations textarea')");
  const tab = ".pane-active [data-tab-drag-handle]";
  await driver.evaluate(`document.querySelector('${tab}').focus()`);
  await press(client, "F6", 117);
  assert.ok(await driver.evaluate(`${active}.matches('${tab}')`));

  // もう一方で削除したときのライブラリー更新を、ネイティブの確認ダイアログを介さず発生させる。
  await press(client, "ArrowLeft", 37, CTRL | ALT);
  await driver.waitFor("document.querySelector('.annotations [data-edit]')");
  await driver.evaluate(`(async () => {
    const { readBook, changeBook } = await import('/src/lib/annotation-library.svelte.ts');
    const { documentLocation } = await import('/src/lib/annotations.ts');
    const { tabStore } = await import('/src/lib/stores/tab.svelte.ts');
    const tab = tabStore.tabs.find(t => t.id === tabStore.activeTabId);
    const book = await readBook(await documentLocation(tab.source, tab.document));
    await changeBook(book, notes => notes.filter(n => n.id !== book.annotations[0].id));
  })()`);
  await driver.waitFor("!document.querySelector('.annotations article')");
  await press(client, "ArrowRight", 39, CTRL | ALT);
  await driver.waitFor(
    "document.querySelector('.annotations') && !document.querySelector('.annotations article')"
  );
  await driver.evaluate(`document.querySelector('${tab}').focus()`);
  await press(client, "F6", 117);
  await driver.waitFor(`${active}.matches('.pane-active .document-content h1')`);
}

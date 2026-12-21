import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";

const ALT = 1,
  CTRL = 2,
  SHIFT = 8;

// rawKeyDown だけでは WebView2 のボタンが Enter で実行されない。
export async function press(client, key, windowsVirtualKeyCode, modifiers = 0, code = key) {
  const fields = { key, code, windowsVirtualKeyCode, modifiers };
  await client.send(
    "Input.dispatchKeyEvent",
    key === "Enter" ? { type: "keyDown", ...fields, text: "\r" } : { type: "rawKeyDown", ...fields }
  );
  await client.send("Input.dispatchKeyEvent", { type: "keyUp", ...fields });
}

export async function pointer(driver, client, selector, action, verticalFraction = 0.5) {
  const point = await driver.evaluate(`(() => {
    const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x: rect.x + rect.width / 2, y: rect.y + rect.height * ${verticalFraction}};
  })()`);
  const send = (type, fields = {}) =>
    client.send("Input.dispatchMouseEvent", { type, ...point, ...fields });
  await send("mouseMoved");
  if (action === "click") {
    await send("mousePressed", { button: "left", buttons: 1, clickCount: 1 });
    await send("mouseReleased", { button: "left", buttons: 0, clickCount: 1 });
  }
  if (action === "wheel") await send("mouseWheel", { deltaX: 0, deltaY: 140 });
}

export async function clickPaletteCommand(driver, client, id) {
  const palette = 'nav.rail button[title$="(Ctrl+Shift+P)"]';
  await pointer(driver, client, palette, "click");
  await driver.waitFor(`document.activeElement.matches('input[aria-controls=picker-results]') &&
    document.activeElement.value === ""`);

  // 絞り込みなしで、左レールからコマンドまでポインターだけで選べる。
  const option = await driver.evaluate(`(() => {
    const button = [...document.querySelectorAll('#picker-results .picker-result-detail')]
      .find(el => el.textContent === ${JSON.stringify(id)})?.closest('button');
    button?.scrollIntoView({block: 'center'});
    return button?.id;
  })()`);
  assert.ok(option, id);
  await pointer(driver, client, `#${option}`, "click");
  return palette;
}

async function checkFocus(driver, selector) {
  const state = await driver.evaluate(`(() => {
    const el = document.activeElement, style = getComputedStyle(el);
    const bounds = el.getBoundingClientRect();
    const viewport = el.closest('.markdown-body')?.getBoundingClientRect();
    const edge = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    return {
      focused: el.matches(${JSON.stringify(selector)}) && el.matches(':focus-visible'),
      opacity: style.opacity, outline: style.outlineStyle, width: style.outlineWidth,
      duration: style.transitionDuration,
      opaque: !style.backgroundColor.startsWith('rgba('),
      fits: bounds.top - edge >= viewport?.top && bounds.bottom + edge <= viewport?.bottom
    };
  })()`);
  assert.deepEqual(
    state,
    {
      focused: true,
      opacity: "1",
      outline: "solid",
      width: "2px",
      duration: "0s",
      opaque: true,
      fits: true,
    },
    selector
  );
}

async function verifyButtons(driver, client) {
  const copy = ".code-copy-button";
  const diagram = ".mermaid-rendered .lightbox-trigger-button";
  const image = "a .lightbox-trigger-button";
  const tab = (back = false) => press(client, "Tab", 9, back ? SHIFT : 0);
  const checkLink = async () =>
    assert.equal(await driver.evaluate("document.activeElement.matches('a:has(img)')"), true);
  const enter = () => press(client, "Enter", 13);
  const openAndClose = async (selector) => {
    await checkFocus(driver, selector);
    await enter();
    await driver.waitFor("document.activeElement.matches('[role=dialog] > button')");
    await press(client, "Escape", 27);
    await driver.waitFor("!document.querySelector('[role=dialog]')");
    await checkFocus(driver, selector);
  };
  await pointer(driver, client, ".markdown-body h1", "click");
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await driver.waitFor(
    `[...document.querySelectorAll('.markdown-body button')].every(el => getComputedStyle(el).opacity === "0")`
  );
  for (const selector of ["a[href]", "pre.shiki", copy]) {
    await tab();
    assert.equal(
      await driver.evaluate(`document.activeElement.matches(${JSON.stringify(selector)})`),
      true,
      selector
    );
  }
  await checkFocus(driver, copy);
  // テスト用の WebView に限り、実際のクリップボードに書き込まずに内容を照合する。
  await driver.evaluate(`(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { async writeText(text) { this.copied = text; } }
    });
  })()`);
  try {
    await enter();
    await driver.waitFor(
      "document.activeElement.matches('.code-copy-success') && document.querySelector('.code-copy-message')?.textContent"
    );
    assert.equal(
      (await driver.evaluate("navigator.clipboard.copied")).trimEnd(),
      "const value = 7;"
    );
    await checkFocus(driver, copy);
    await pointer(driver, client, copy, "hover");
    await checkFocus(driver, copy);
    await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await driver.waitFor("!document.querySelector('.code-copy-success')");
    await checkFocus(driver, copy);
  } finally {
    await driver.evaluate("delete navigator.clipboard");
  }
  await tab();
  await openAndClose(diagram);
  await tab(); // リンク付き画像のリンク
  await checkLink();
  await tab();
  await openAndClose(image);
  await tab();
  assert.equal(await driver.evaluate("document.activeElement.textContent"), "End");
  for (const selector of [image, "a:has(img)", diagram, copy]) {
    await tab(true);
    if (selector === "a:has(img)") await checkLink();
    else await checkFocus(driver, selector);
  }
}

// WebView2 は別の CDP 接続を閉じると印刷のエミュレーションを解除することがある。
// 切り替えからスタイルの読み取りまで同じ接続を使う。
export async function evaluatePrint(client, expression, features = []) {
  await client.send("Emulation.setEmulatedMedia", { media: "print", features });
  try {
    const { result, exceptionDetails } = await client.send("Runtime.evaluate", {
      expression: `(async () => {
        if (!matchMedia("print").matches) throw new Error("Print media is inactive");
        return (${expression});
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    assert.ok(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  } finally {
    await client.send("Emulation.setEmulatedMedia", { media: "screen", features });
  }
}

async function verifyPrint(client) {
  const result = await evaluatePrint(
    client,
    `(async () => {
      const { printDocument } = await import("/src/lib/actions/export-actions.ts");
      const original = window.print;
      let result;
      window.print = () => {
        const target = document.querySelector(".print-target");
        const controls = document.querySelectorAll(
          ".titlebar, .rail, .pane-label, .active-tab, .code-copy-button, .lightbox-trigger-button, .titlebar .icon-button"
        );
        result = {
          panes: [...document.querySelectorAll(".viewer-pane")].filter(p => p.checkVisibility()).length,
          content: target.querySelector("h1").textContent,
          line: getComputedStyle(target, "::before").content,
          visible: [...controls].filter(el => el.checkVisibility()).map(el => el.className)
        };
      };
      try { await printDocument(); } finally { window.print = original; }
      return result;
    })()`
  );
  assert.deepEqual(result, { panes: 1, content: "Keyboard", line: "none", visible: [] });
}

// Ctrl+J で一時レイアウトを保存しない。タブを選ぶときは先にパネルを開く。
export function setPanels(driver, sidebar, toc, tab = null) {
  return driver.evaluate(`(async () => {
    const { settingsStore: s } = await import('/src/lib/stores/settings.svelte.ts');
    const { panels } = await import('/src/lib/actions/panels.svelte.ts');
    const previous = [s.settings.sidebarVisible, s.settings.tocVisible, panels.tocTab];
    const selected = ${JSON.stringify(tab)};
    if (selected && selected !== panels.tocTab) {
      if (!s.settings.tocVisible) s.toggleToc();
      panels.selectToc(selected);
    }
    s.setSidebarVisible(${sidebar});
    if (s.settings.tocVisible !== ${toc}) s.toggleToc();
    return previous;
  })()`);
}

async function verifyPanes(driver, client, resize) {
  const layout = () =>
    driver.evaluate(`[...document.querySelectorAll(".viewer-pane")].map(pane => {
    const header = pane.querySelector(".panel-header");
    const label = pane.querySelector(".pane-label");
    const tab = pane.querySelector(".active-tab");
    return {
      line: getComputedStyle(pane,"::before").borderTopWidth,
      selected: [getComputedStyle(tab,"::after").bottom, getComputedStyle(tab,"::after").borderTopWidth],
      visible: label.checkVisibility({visibilityProperty: true}),
      reserved: label.offsetWidth > 0,
      positions: [header.offsetHeight, header.firstElementChild.clientWidth,
        ...[...header.querySelectorAll("button")].map(b => b.getBoundingClientRect().x)]
    };
  })`);
  const left = ".viewer-pane:first-child",
    right = ".viewer-pane:last-child";
  const active = (pane) =>
    driver.waitFor(
      `document.querySelectorAll('.pane-active').length === 1 && !!document.querySelector('${pane}.pane-active')`
    );
  await press(client, "\\", 220, CTRL, "Backslash");
  await active(right);
  await driver.waitFor("document.querySelectorAll('.markdown-body h1').length===2");
  assert.deepEqual(
    await driver.evaluate(`[...document.querySelectorAll('.viewer-pane')].map(p =>
      p.querySelectorAll('a .lightbox-trigger-button').length)`),
    [1, 1]
  );
  const before = await layout();
  assert.deepEqual(
    before.map((p) => p.line),
    ["0px", "3px"]
  );
  assert.deepEqual(
    before.map((p) => p.selected),
    [
      ["0px", "2px"],
      ["0px", "2px"],
    ]
  );
  assert.deepEqual(
    before.map((p) => p.visible),
    [false, true]
  );

  // 中央のリンク付き画像を避け、前後とも通常の段落が並ぶ本文下部を操作する。
  const leftBody = (action) => pointer(driver, client, left + " .markdown-body", action, 0.8);
  await leftBody("hover");
  await active(right);
  await leftBody("wheel");
  await driver.waitFor(`document.querySelector('${left} .markdown-body').scrollTop > 0`);
  await active(right);
  await leftBody("click");
  await active(left);
  const after = await layout();
  assert.deepEqual(
    after.map((p) => p.visible),
    [true, false]
  );
  assert.deepEqual(
    after.map((p) => p.positions),
    before.map((p) => p.positions)
  );
  await press(client, "ArrowRight", 39, CTRL | ALT);
  await active(right);
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor(`document.activeElement.matches('${right} .find-panel input')`);
  await press(client, "Escape", 27);
  await press(client, "ArrowLeft", 37, CTRL | ALT);
  await active(left);
  await press(client, "Tab", 9);
  await driver.waitFor(`document.activeElement.matches('${left} .markdown-body a')`);

  const outside = await driver.evaluate(
    "innerWidth - document.querySelector('.viewer-pane').parentElement.clientWidth"
  );
  for (const width of [419, 420, 421]) {
    await resize(outside + 2 * width + 6);
    await driver.waitFor(`document.querySelector('.viewer-pane').clientWidth === ${width}`);
    const panes = await layout();
    assert.deepEqual(
      panes.map((p) => p.visible),
      [width >= 420, false]
    );
    assert.deepEqual(
      panes.map((p) => p.reserved),
      [width >= 420, width >= 420]
    );
    assert.deepEqual(
      panes.map((p) => p.line),
      ["3px", "0px"]
    );
  }
  await resize(outside + 565);
  await driver.waitFor(
    "document.querySelector('.pane-hidden') && document.querySelector('.pane-active').clientWidth === 565"
  );
  assert.equal((await layout())[0].visible, true);
  await resize(outside + 566);
  await driver.waitFor(
    "!document.querySelector('.pane-hidden') && document.querySelector('.pane-active').clientWidth === 280"
  );
  assert.equal((await layout())[0].visible, false);
  await resize(1420);
  await driver.waitFor(`(async () =>
    !(await import('/src/lib/actions/panels.svelte.ts')).panels.compactToc)()`);
  await setPanels(driver, false, true, "toc");
  const target = '.outline-entry[title="Destination"]';
  await driver.waitFor(`!!document.querySelector('${target}')`);
  await pointer(driver, client, target, "click");
  await active(left);
  await driver.waitFor(`document.querySelector('${left} .markdown-body').scrollTop > 900`);
  assert.equal(
    await driver.evaluate(`document.querySelector('${right} .markdown-body').scrollTop`),
    0
  );
  await verifyPrint(client);
  await press(client, "\\", 220, CTRL | SHIFT, "Backslash");
  await driver.waitFor(
    "document.querySelectorAll('.viewer-pane').length===1 && !document.querySelector('.pane-label, .pane-active')"
  );
}

export async function verifyFocusVisibility(driver, workDir) {
  const file = path.join(workDir, "fixtures", "focus-visibility.md");
  writeFileSync(
    file,
    [
      "# Keyboard",
      "[Start](#destination)",
      "```typescript\nconst value = 7;\n```",
      "```mermaid\nflowchart LR\nA --> B\n```",
      '<a href="basic.md"><img src="images/pixel.GIF" width="80" height="60" alt="Linked image"></a>',
      "[End](#destination)",
      "Paragraph\n\n".repeat(55),
      "## Destination",
    ].join("\n\n")
  );
  await driver.evaluate("window.__e2e.resetSession()");
  const client = await driver.connect();
  const resize = (width) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const previous = await setPanels(driver, false, false);
  try {
    await resize(1420);
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
    await driver.waitFor(
      "document.querySelector('.mermaid-rendered .lightbox-trigger-button') && document.querySelector('a img')?.naturalWidth > 0",
      { timeoutMs: 30000 }
    );
    await verifyButtons(driver, client);
    await verifyPanes(driver, client, resize);
  } finally {
    try {
      await setPanels(driver, ...previous);
      await client.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      client.close();
    }
  }
}

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { evaluatePrint, pointer, press, setPanels } from "./focus-visibility.mjs";

const settings = (driver, code) =>
  driver.evaluate(`(async () => {
    const { settingsStore: s } = await import('/src/lib/stores/settings.svelte.ts');
    ${code}
  })()`);

export function contrast(foreground, background) {
  function luminance(color) {
    const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
    // color-mix(in srgb, …) の計算値は 0〜1 の成分で返る。
    const channels = rgb ?? color.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)\)$/);
    assert.ok(channels, `Expected an opaque sRGB color, got ${color}`);
    const [r, g, b] = channels.slice(1).map((channel) => {
      const c = rgb ? Number(channel) / 255 : Number(channel);
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function verifySyntaxColors(driver, client, mode, theme) {
  // 先頭は空行を含むテキスト。続く TypeScript と HTML で構文色を測る。
  const readColors = `[...document.querySelectorAll(".document-content pre.shiki")].slice(1).map(pre => ({
    background: getComputedStyle(pre).backgroundColor,
    colors: [...new Set([...pre.querySelectorAll(".line span")]
      .filter(span => span.textContent.trim()).map(span => getComputedStyle(span).color))]
  }))`;
  const samples = await driver.evaluate(readColors);
  assert.equal(samples.length, 2);
  for (const { background, colors } of samples) {
    assert.ok(colors.length > 1, `Expected syntax colors for ${theme}`);
    for (const color of colors) {
      assert.ok(
        contrast(color, background) >= 4.5,
        `${mode} / ${theme}: ${color} on ${background}`
      );
    }
  }
  const printed = await evaluatePrint(client, readColors, [
    { name: "forced-colors", value: "none" },
  ]);
  assert.deepEqual(printed, samples, `${mode} / ${theme}: print colors`);
}

async function setTheme(driver, mode) {
  await settings(driver, `s.setTheme("${mode}");`);
  await driver.waitFor(
    `document.documentElement.classList.contains("dark") === ${mode === "dark"}`
  );
}

async function verifyCodeThemes(driver, client) {
  const themes = await driver.evaluate(
    `import('/src/lib/markdown/highlighter.ts').then(m => Object.keys(m.HIGHLIGHT_THEME_LOADERS))`
  );
  assert.ok(themes.length >= 9);
  for (const mode of ["light", "dark"]) {
    await setTheme(driver, mode);
    for (const theme of themes) {
      await settings(driver, `s.setCodeTheme(${JSON.stringify(theme)});`);
      await driver.waitFor(`!!document.querySelector("pre.shiki.line-numbers.${theme} .line")`);
      const [fg, bg, code] = await driver.evaluate(`(() => {
        const pre = document.querySelector("pre.shiki");
        return [getComputedStyle(pre.querySelector(".line"), "::before").color,
          getComputedStyle(pre).backgroundColor, pre.textContent.trim()];
      })()`);
      assert.ok(contrast(fg, bg) >= 4.5, `${mode} / ${theme}: ${fg} on ${bg}`);
      assert.equal(code, "one\n\nthree");
      if (theme === "github-dark-high-contrast" || theme === "github-light-high-contrast") {
        await verifySyntaxColors(driver, client, mode, theme);
      }
      if (theme === "github-light-high-contrast") {
        const button = ".document-content pre.github-light-high-contrast + .code-copy-button";
        await pointer(driver, client, button, "move");
        await driver.waitFor(`!!document.querySelector("${button}:hover")`);
        const [icon, surface] = await driver.evaluate(`(() => {
          const style = getComputedStyle(document.querySelector("${button}:hover"));
          return [style.color, style.backgroundColor];
        })()`);
        assert.ok(contrast(icon, surface) >= 4.5, `${mode} / copy: ${icon} on ${surface}`);
      }
    }
  }
  await settings(driver, "s.toggleLineNumbers()");
  await driver.waitFor("!!document.querySelector('pre.shiki:not(.line-numbers)')");
}

async function verifyArrows(driver, root) {
  const [background, strokes, marker, svg, width] = await driver.evaluate(`(() => {
    const outer = document.querySelector('${root} [data-hiranoa-screen="mermaid"]');
    const svg = outer.querySelector("svg");
    const edges = [...svg.querySelectorAll(".edgePaths path")];
    const tip = edges[0].getAttribute("marker-end").split("#")[1].split(")")[0];
    const style = getComputedStyle([...svg.querySelectorAll("marker")].find(m => m.id === tip).firstElementChild);
    let bg = outer;
    while (bg.parentElement && getComputedStyle(bg).backgroundColor === "rgba(0, 0, 0, 0)") bg=bg.parentElement;
    return [getComputedStyle(bg).backgroundColor, edges.map(e => {
      const { stroke, strokeWidth, strokeDasharray } = getComputedStyle(e);
      return [stroke, strokeWidth, strokeDasharray];
    }), [style.stroke, style.fill], svg.outerHTML, svg.getBoundingClientRect().width];
  })()`);
  const [normal, explicit, thick, dotted] = strokes;
  assert.equal(normal[1], "2px");
  assert.ok(contrast(normal[0], background) >= 3);
  assert.deepEqual(marker, [normal[0], normal[0]]);
  assert.deepEqual(explicit.slice(0, 2), ["rgb(255, 0, 102)", "4px"]);
  assert.ok(parseFloat(thick[1]) > parseFloat(normal[1]));
  assert.ok(parseFloat(dotted[2]) > 0);
  assert.equal(dotted[1], "1px");
  assert.doesNotMatch(svg, /data-hiranoa-screen|#738d87/i);
  return width;
}

async function verifyLightboxBorder(driver) {
  for (const mode of ["light", "dark"]) {
    await setTheme(driver, mode);
    const { border, background, width, style, close } = await driver.evaluate(`(() => {
      const bar = getComputedStyle(document.querySelector(".lightbox .controls"));
      return {
        border: bar.borderColor, background: bar.backgroundColor,
        width: bar.borderWidth, style: bar.borderStyle,
        close: getComputedStyle(document.querySelector(".lightbox .close")).borderColor
      };
    })()`);
    assert.equal(width, "1px");
    assert.equal(style, "solid");
    if (mode === "dark") {
      assert.ok(contrast(border, background) >= 3, `Lightbox border: ${border} on ${background}`);
      assert.notEqual(border, close);
    } else {
      assert.equal(border, close);
    }
  }
}

async function findText(driver, query) {
  await driver.key("Ctrl+F");
  await driver.waitFor("document.activeElement.matches('.find-panel input')");
  await driver.evaluate(`(() => {
    const input = document.querySelector(".find-panel input");
    input.value = ${JSON.stringify(query)};
    input.dispatchEvent(new Event("input", {bubbles:true}));
  })()`);
  // 再度開いた直後は、前の検索語にも同じ件数の一致がある。
  await driver.waitFor(
    `document.querySelector('.find-panel .result-row[aria-current] mark')?.textContent === ${JSON.stringify(query)}`
  );
}

async function resultRows(driver) {
  return driver.evaluate(`[...document.querySelectorAll(".find-panel .result-row")].map(row => {
    const sign = row.querySelector(".current-indicator");
    const line = sign.nextElementSibling;
    const box = sign.getBoundingClientRect();
    const number = line.getBoundingClientRect();
    return {
      current: row.getAttribute("aria-current") === "true",
      marker: sign.checkVisibility({visibilityProperty:true, opacityProperty:true}) && sign.innerText,
      color: getComputedStyle(sign).color,
      background: getComputedStyle(row).backgroundColor,
      lineColor: getComputedStyle(line).color,
      room: box.width > 0 && box.right <= number.left,
      layout: [number.x, line.nextElementSibling.getBoundingClientRect().x, row.offsetHeight]
    };
  })`);
}

async function verifyCurrentMatchInNote(driver, client, quote) {
  await findText(driver, "舟を確認");
  const marks = 'document.querySelectorAll("mark[data-hiranoa-screen=match]")';
  const ready = `${marks}.length === 2 &&
    [...(CSS.highlights.get("hiranoa-note-blue") ?? [])].some(r => r.toString() === ${JSON.stringify(quote)})`;
  // 文字の範囲から同じ行だけを切り出す。入力カーソルや結果一覧は含めない。
  const capture = async (index) => {
    await driver.waitFor(
      `${ready} && ${marks}[${index}].classList.contains("search-match-current")`
    );
    const { clip, blue } = await driver.evaluate(`(() => {
      const [first, last] = ${marks};
      const range = new Range();
      range.setStart(first, 0);
      range.setEnd(last, last.childNodes.length);
      const r = range.getBoundingClientRect();
      return {
        blue: getComputedStyle(first, "::highlight(hiranoa-note-blue)").backgroundColor,
        clip: { x: Math.floor(r.x) - 4, y: Math.floor(r.y) - 4,
          width: Math.ceil(r.width) + 9, height: Math.ceil(r.height) + 9, scale: 1 }
      };
    })()`);
    assert.equal(blue, "rgb(186, 230, 253)");
    const { data } = await client.send("Page.captureScreenshot", { format: "png", clip });
    return { clip, data };
  };
  const first = await capture(0);
  const rows = await resultRows(driver);
  assert.deepEqual(
    rows.map((r) => r.marker),
    ["▶", ""]
  );
  assert.ok(rows.every((r) => r.room));
  const selected = rows[0];
  assert.ok(contrast(selected.color, selected.background) >= 3);
  assert.ok(contrast(selected.lineColor, selected.background) >= 4.5);
  // 同じ行番号の 2 件。ポインターを残したまま選択だけを動かす。
  const top = ".find-panel .result-row:first-child";
  await pointer(driver, client, top, "move");
  await driver.waitFor(`document.querySelector("${top}").matches(":hover")`);
  assert.deepEqual(await resultRows(driver), rows);
  await press(client, "Enter", 13);
  const second = await capture(1);
  const next = await resultRows(driver);
  assert.deepEqual(
    next.map((r) => [r.current, r.marker]),
    [
      [false, ""],
      [true, "▶"],
    ]
  );
  assert.deepEqual(
    next.map((r) => r.layout),
    rows.map((r) => r.layout)
  );
  assert.equal(next[1].background, selected.background);
  assert.notEqual(next[0].background, selected.background);
  assert.deepEqual(second.clip, first.clip);
  assert.ok(first.data !== second.data, "The current match must remain visible under a note");
  await press(client, "Enter", 13, 8);
  const back = await capture(0);
  assert.ok(back.data === first.data, "Shift+Enter must restore the first match");
  await driver.evaluate(`document.querySelector("${top}").focus()`);
  await press(client, "Tab", 9);
  await driver.waitFor('document.activeElement.matches(".result-row:nth-child(2):focus-visible")');
  assert.deepEqual(await resultRows(driver), rows);
  await press(client, "Escape", 27);
  await driver.waitFor('!document.querySelector(".find-panel, [data-hiranoa-screen=match]")');
}

function selectParagraph(driver, i) {
  return driver.evaluate(`(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelectorAll(".document-content > p")[${i}]);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  })()`);
}

async function highlightParagraph(driver, i, color) {
  await selectParagraph(driver, i);
  const selector = `[data-annotation-toolbar] [data-pick=${color}]`;
  await driver.waitFor(`!!document.querySelector('${selector}')`);
  await driver.click(selector);
  await driver.waitFor(
    `CSS.highlights.get("hiranoa-note-${color}")?.size === 1 && !document.querySelector("[data-annotation-toolbar]")`
  );
}

async function verifyLinkUnderline(driver, client, open) {
  await open(
    "link-underline.md",
    [
      "[朝の記録表](#day)を開く。次は[岸辺の記録](#day)へ。[帰りの舟](#day)。",
      '<a href="#day"><mark class="search-match">原文の印</mark></a>',
      "## Day",
    ].join("\n\n")
  );
  const links = 'document.querySelectorAll(".document-content p a")';
  await driver.waitFor(`${links}.length === 4 && ${links}[1].textContent === "岸辺の記録"`);
  const styles = `[...${links}].map(a => {
    const s = getComputedStyle(a);
    return {line:s.borderBottomWidth, offset:s.paddingBottom, decoration:s.textDecorationLine,
      ink:s.borderBottomColor, text:s.color, width:a.getBoundingClientRect().width};
  })`;
  const second = `${links}[1]`;
  const close = async () => {
    await press(client, "Escape", 27);
    await driver.waitFor('!document.querySelector(".find-panel, [data-hiranoa-screen=match]")');
  };
  for (const theme of ["light", "dark"]) {
    await setTheme(driver, theme);
    const original = await driver.evaluate(styles);
    await findText(driver, "記録");
    await driver.waitFor(`!!${links}[0].querySelector(".search-match-current.search-link-outer")`);
    const rows = await driver.evaluate(styles);
    assert.deepEqual(rows.slice(2), original.slice(2));
    for (const [i, row] of rows.slice(0, 2).entries()) {
      assert.equal(row.width, original[i].width);
      assert.equal(row.line, "1px");
      assert.equal(row.decoration, "none");
      assert.equal(row.ink, row.text);
      assert.equal(row.offset, "5px");
    }
    await press(client, "Enter", 13);
    await driver.waitFor(`!!${second}.querySelector(".search-match-current")`);
    assert.deepEqual(await driver.evaluate(styles), rows);
    await close();
    assert.deepEqual(await driver.evaluate(styles), original);
  }

  // 先頭の mark はリンクの外。続きの span だけがあるリンクにも下線を引く。
  await findText(driver, "次は岸辺");
  await driver.waitFor(`!!${second}.querySelector("span.search-match-current.search-link-outer")`);
  assert.deepEqual(
    (await driver.evaluate(styles)).map((r) => r.line),
    ["0px", "1px", "0px", "0px"]
  );
  const print = await evaluatePrint(client, styles, [{ name: "forced-colors", value: "none" }]);
  assert.equal(print[1].line, "0px");
  // 印刷用の表示では検索欄が非表示になり、入力フォーカスを失う。
  await driver.click(".find-panel button:has(.lucide-x)");
  await driver.waitFor('!document.querySelector(".find-panel, [data-hiranoa-screen=match]")');

  // 行間が狭い折り返しでは次の行の検索枠に隠れない位置に線を移す。
  await findText(driver, "岸辺の記録");
  const paragraph = `${second}.closest("p")`;
  await driver.evaluate(`${paragraph}.style.width = "3em"`);
  await driver.waitFor(
    `${second}.getClientRects().length > 1 && getComputedStyle(${second}).paddingBottom === "3px"`
  );
  const tight = (await driver.evaluate(styles))[1];
  assert.ok(contrast(tight.ink, "rgb(255, 243, 214)") >= 3);
  assert.ok(contrast(tight.ink, "rgb(23, 34, 33)") >= 3);
  await driver.evaluate(`${paragraph}.style.removeProperty("width")`);
  await driver.waitFor(`getComputedStyle(${second}).paddingBottom === "5px"`);
  await press(client, "F6", 117);
  await driver.waitFor(`document.activeElement === ${paragraph}`);
  await press(client, "Tab", 9);
  await press(client, "Tab", 9);
  await driver.waitFor(
    `document.activeElement === ${second} && ${second}.matches(":focus-visible")`
  );
  const focus = await driver.evaluate(`(() => {
    const s = getComputedStyle(${second});
    return [s.outlineWidth, s.outlineOffset, s.borderBottomWidth];
  })()`);
  assert.deepEqual(focus, ["2px", "2px", "1px"]);
  await close();

  await open(
    "link-media.md",
    [
      "[図版 $x$](#day)と[図版](#day)",
      '<a href="#day" style="display:inline-block">図版</a>',
      "## Day",
    ].join("\n\n")
  );
  await driver.waitFor(`${links}.length === 3 && !!${links}[0].querySelector(".katex")`);
  const height = `${links}[2].closest("p").getBoundingClientRect().height`;
  const before = await driver.evaluate(height);
  await findText(driver, "図版");
  await driver.waitFor(`!!${second}.querySelector(".search-link-outer")`);
  assert.deepEqual(
    (await driver.evaluate(styles)).map((r) => r.line),
    ["0px", "1px", "0px"]
  );
  assert.equal(await driver.evaluate(height), before);
  await close();
}

async function verifyWrappedLinkUnderline(driver, client, open) {
  const phrase = "岸辺の記録次の日の朝";
  await open(
    "link-wrap.md",
    [
      "[岸辺の記録](#day)次の日の朝",
      `#### [${phrase}](#day)`,
      `[${phrase}](#day)本文`,
      "## Day",
    ].join("\n\n")
  );
  const block = (selector) => `document.querySelector(".document-content ${selector}")`;
  const first = block("p:first-child");
  const heading = block("h4");
  const last = block("h4 + p");
  await driver.waitFor(`!!${last}`);
  await driver.evaluate(
    `${first}.style.width = ${heading}.style.width = "5em"; ${last}.style.width = "10em"`
  );
  const heights = `[${first},${heading},${last}].map(p => p.getBoundingClientRect().height)`;
  const before = await driver.evaluate(heights);
  const padding = (p) => `getComputedStyle(${p}.querySelector("a")).paddingBottom`;
  const previous = await settings(driver, "return {...s.settings.readingLayout}");
  try {
    await findText(driver, phrase);
    // リンクの外に続く検索枠も、次行から前の行の下線を覆う。
    await driver.waitFor(`${padding(first)} === "3px" && ${padding(last)} === "5px"`);
    assert.equal(await driver.evaluate(`${first}.querySelector("a").getClientRects().length`), 1);
    await press(client, "Enter", 13);
    await driver.waitFor(`!!${heading}.querySelector(".search-match-current")`);
    const inner = await driver.evaluate(`(() => {
      const a = ${heading}.querySelector("a");
      const s = getComputedStyle(a.querySelector("mark"));
      return [a.getClientRects().length, s.textDecorationLine, s.textDecorationThickness];
    })()`);
    assert.deepEqual(inner, [2, "underline", "1px"]);
    assert.deepEqual(await driver.evaluate(heights), before);
    await settings(
      driver,
      "s.setReadingLayout({...s.settings.readingLayout, letterSpacing: 0.12})"
    );
    await driver.waitFor(`${padding(last)} === "3px"`);
    assert.equal((await driver.evaluate(heights))[2], before[2]);
  } finally {
    await settings(driver, `s.setReadingLayout(${JSON.stringify(previous)})`);
  }
  await driver.waitFor(`${padding(last)} === "5px"`);
  await press(client, "Escape", 27);
  await driver.waitFor('!document.querySelector(".find-panel, [data-hiranoa-screen=match]")');

  // 後半だけが一致する場合も、1 行目のリンク下線を 2 行目の検索枠から守る。
  await driver.evaluate(`${last}.style.width = "5em"`);
  await findText(driver, "次の日の朝");
  await driver.waitFor(`!!${first}.querySelector(".search-match-current")`);
  await press(client, "Enter", 13);
  await press(client, "Enter", 13);
  await driver.waitFor(`!!${last}.querySelector(".search-match-current")`);
  assert.equal(await driver.evaluate(`${last}.querySelector("a").getClientRects().length`), 2);
  assert.equal(await driver.evaluate(`${last}.querySelector("mark").getClientRects().length`), 1);
  assert.equal(await driver.evaluate(padding(last)), "3px");
  // 枠がすでにある状態で再計測しても、枠の太さを行間に含めない。
  await driver.evaluate(`${last}.style.width = "12em"`);
  await driver.waitFor(`${padding(last)} === "5px"`);
  await driver.evaluate(`${last}.style.width = "5em"`);
  await driver.waitFor(`${padding(last)} === "3px"`);
  await press(client, "Escape", 27);
  await driver.waitFor('!document.querySelector(".find-panel, [data-hiranoa-screen=match]")');
}

function resize(client, width, height) {
  return client.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
}

async function verifyRepeatedQuotes(driver, client, open) {
  const text = "## 朝\n\n舟を確認。\n\n## 昼\n\n舟を確認。";
  const file = "repeated-quotes.md";
  await open(file, text);
  await driver.waitFor('document.querySelector(".document-content h2")?.innerText.trim() === "朝"');
  await highlightParagraph(driver, 1, "blue");
  const keys = `[...document.querySelectorAll(".annotations .annotation-key")]`;
  await driver.waitFor(`${keys}.length === 1 && !${keys}[0].offsetHeight`);
  await highlightParagraph(driver, 0, "yellow");
  await driver.waitFor(`${keys}.length === 2 && ${keys}.every(e => e.offsetHeight)`);
  const rows = await driver.evaluate(`${keys}.map(e => ({
    location: e.querySelector("bdi").innerText,
    color: e.innerText.trim().split(/\\s/)[0],
    names: [...e.closest("article").querySelectorAll("button")].map(b => b.getAttribute("aria-label"))
  }))`);
  assert.deepEqual(
    rows.map((r) => r.location),
    ["朝", "昼"]
  );
  for (const row of rows) {
    assert.equal(row.names.length, 3);
    assert.ok(
      row.names.every(
        (name) =>
          name.includes(row.location) && name.includes(row.color) && name.includes("舟を確認。")
      )
    );
  }
  assert.equal(new Set(rows.flatMap((row) => row.names)).size, 6);
  const target = ".annotations article[data-color=blue]";
  await driver.evaluate(`document.querySelector("${target} button:has(q)").focus()`);
  await press(client, "Enter", 13);
  await press(client, "F6", 117);
  await driver.waitFor(
    'document.activeElement === document.querySelector(".document-content > p:nth-of-type(2)")'
  );

  await resize(client, 580, 700);
  await driver.waitFor('!document.querySelector(".annotations")');
  await verifyAnnotationDrawer(driver, client);
  await resize(client, 1320, 900);
  await driver.waitFor(`document.querySelector("${target} button:has(q)")`);

  // 文書の変更で位置不明になった行には、古い見出しも移動操作も残さない。
  await open(file, text.replace("昼", "夕方") + "\n\n時計を合わせた。");
  await driver.waitFor(`!!document.querySelector("${target} strong")`);
  assert.equal(await driver.evaluate(`!!document.querySelector("${target} button:has(q)")`), false);
  const unresolved = await driver.evaluate(`document.querySelector("${target} bdi").innerText`);
  assert.ok(unresolved.includes("2") && !unresolved.includes("昼"));

  await selectParagraph(driver, 2);
  await driver.waitFor(
    `document.querySelector("${target} [data-reattach]")?.getAttribute("aria-label")?.includes(${JSON.stringify(unresolved)})`
  );
  await driver.click(`${target} [data-reattach]`);
  await driver.waitFor(
    `document.querySelector("${target} button q")?.textContent === "時計を合わせた。"`
  );
  assert.ok(
    await driver.evaluate(
      `${keys}.length === 2 && ${keys}.every(e => !e.offsetHeight) && !document.querySelector(".annotations article button[aria-label]")`
    )
  );
}

async function verifyAnnotationDrawer(driver, client) {
  const openNotes = async () => {
    await press(client, "j", 74, 2, "KeyJ");
    await driver.waitFor(
      'document.activeElement.closest("#toc-drawer") && document.querySelector(".annotations")'
    );
  };
  // 昼の段落が見えたまま一時パネルで朝を選び直す。
  await openNotes();
  await press(client, "Escape", 27);
  await driver.waitFor(
    'document.activeElement === document.querySelector(".document-content > p:nth-of-type(2)")'
  );
  await openNotes();
  await pointer(driver, client, ".annotations article[data-color=yellow] button:has(q)", "click");
  await driver.waitFor('!document.querySelector("#toc-drawer")');
  assert.ok(await driver.evaluate('document.activeElement.matches(".document-content")'));
  await press(client, "F6", 117);
  await driver.waitFor(
    'document.activeElement === document.querySelector(".document-content > p:first-of-type") && getComputedStyle(document.activeElement).outlineWidth === "3px"'
  );

  // 下書き中はタイトルバーの起点へ戻し、そこでの Esc でメモを失わない。
  await selectParagraph(driver, 0);
  await driver.waitFor('document.querySelector("[data-add-memo]")');
  await driver.click("[data-add-memo]");
  const memo = "[data-annotation-toolbar] textarea";
  await driver.waitFor(`document.activeElement.matches("${memo}")`);
  await client.send("Input.insertText", { text: "保存前のメモ" });
  await pointer(driver, client, "[data-open-annotations]", "click");
  const noon = "#toc-drawer article[data-color=blue] button:has(q)";
  await driver.waitFor(`document.querySelector("${noon}")`);
  await pointer(driver, client, noon, "click");
  await driver.waitFor('document.activeElement.matches("[data-open-annotations]")');
  await press(client, "Escape", 27);
  assert.equal(await driver.evaluate(`document.querySelector("${memo}")?.value`), "保存前のメモ");
  await driver.evaluate(`document.querySelector("${memo}").focus()`);
  await press(client, "Escape", 27);
  await driver.waitFor(`!document.querySelector("${memo}")`);
}

async function verifyMarkers(driver, client) {
  for (const [i, color] of ["yellow", "blue", "pink"].entries()) {
    await highlightParagraph(driver, i, color);
  }
  await findText(driver, "朝の光が水面");
  await driver.waitFor(
    "document.querySelectorAll('.search-match-current[data-hiranoa-screen]').length === 2 && document.querySelectorAll('.annotations article').length === 3"
  );
  const styles = () =>
    driver.evaluate(`(() => {
    const rows = [...document.querySelectorAll(".find-panel [role=region] button")];
    const pieces = [...document.querySelectorAll('[data-hiranoa-screen="match"]')];
    const samples = [...document.querySelectorAll(".annotations .annotation-key")];
    return {
      indicators: rows.map(row => row.querySelector("[aria-hidden]").innerText),
      ends: pieces.map(e => {
        const s = getComputedStyle(e);
        if (!matchMedia("(forced-colors: active)").matches) {
          const side = x => s.boxShadow.includes("rgb(113, 58, 18) " + x + "px 0px") ? "1px" : "0px";
          return [side(-1), side(1), s.borderTopWidth];
        }
        return [s.borderInlineStartWidth, s.borderInlineEndWidth, s.borderTopWidth];
      }),
      link: getComputedStyle(document.querySelector(".document-content p a")).borderBottomWidth,
      words: rows.map(row => getComputedStyle(row.querySelector("mark")).textDecorationLine),
      samples: samples.map(e => getComputedStyle(e.firstElementChild).borderBottomStyle),
      lines: samples.map(e => {
        const name = "hiranoa-note-" + e.closest("article").dataset.color;
        const range = [...CSS.highlights.get(name)][0];
        const style = getComputedStyle(range.startContainer.parentElement, "::highlight(" + name + ")");
        return [style.textDecorationLine, style.textDecorationStyle, range.toString()];
      })
    };
  })()`);
  const text = ["朝の光が水面。", "朝の光が水面に。舟を確認。舟を確認。", "記録。"];
  const normal = await styles();
  assert.deepEqual(normal.ends, [
    ["1px", "0px", "2px"],
    ["0px", "1px", "2px"],
    ["0px", "0px", "0px"],
  ]);
  const media = (value) =>
    client.send("Emulation.setEmulatedMedia", {
      media: "screen",
      features: [{ name: "forced-colors", value }],
    });
  await media("active");
  const active = await styles();
  assert.deepEqual(active.indicators, ["▶", ""]);
  assert.deepEqual(active.words, ["underline", "underline"]);
  assert.deepEqual(active.ends, [
    ["2px", "0px", "2px"],
    ["0px", "2px", "2px"],
    ["1px", "1px", "0px"],
  ]);
  assert.equal(active.link, "1px");
  assert.deepEqual(active.samples, ["solid", "dotted", "dashed"]);
  assert.deepEqual(
    active.lines,
    active.samples.map((kind, i) => ["underline", kind, text[i]])
  );
  await driver.click(".find-panel [role=region] button:nth-child(2)");
  await driver.waitFor(
    "!!document.querySelector('.document-content p:nth-of-type(2) mark.search-match-current')"
  );
  const next = await styles();
  assert.deepEqual(next.indicators, ["", "▶"]);
  assert.deepEqual(next.ends, [
    ["1px", "0px", "0px"],
    ["0px", "1px", "0px"],
    ["2px", "2px", "2px"],
  ]);
  await media("none");
  assert.deepEqual((await styles()).ends, [
    ["0px", "0px", "0px"],
    ["0px", "0px", "0px"],
    ["1px", "1px", "2px"],
  ]);
  const printBorder = await evaluatePrint(
    client,
    'getComputedStyle(document.querySelector(".search-match-current")).borderTopWidth',
    [{ name: "forced-colors", value: "none" }]
  );
  assert.equal(printBorder, "0px");
  await driver.click(".find-panel button:has(.lucide-x)");
  await driver.waitFor(`!document.querySelector('[data-hiranoa-screen="match"]')`);
  for (const mode of ["light", "dark"]) {
    await setTheme(driver, mode);
    await verifyCurrentMatchInNote(driver, client, text[1]);
  }
  await findText(driver, "朝の雲が水面");
  const pieces = await driver.evaluate(`[...document.querySelectorAll(
    '[data-hiranoa-screen="match"].search-match-current'
  )].map(e => {
    const {left, right} = e.getBoundingClientRect();
    return {left, right, text: e.textContent};
  })`);
  assert.deepEqual(
    pieces.map((p) => p.text),
    ["朝の", "雲", "が水面"]
  );
  assert.ok(Math.abs(pieces[0].right - pieces[1].left) < 0.1);
  assert.ok(Math.abs(pieces[1].right - pieces[2].left) < 0.1);
  await press(client, "Escape", 27);
  await driver.waitFor('!document.querySelector(".find-panel, [data-hiranoa-screen=match]")');
  assert.deepEqual(
    (await styles()).lines.map((row) => row[2]),
    text
  );
}

async function verifyDiagramSymbols(driver, client, open) {
  const diagrams = [
    "classDiagram\n A --() B\n C ()-- D",
    "sequenceDiagram\n autonumber\n A->>B: visit\n B-->>A: reply\n Note left of A: Done",
    "erDiagram\n A }o--o{ B: has\n A ||..o{ C: uses",
    "requirementDiagram\n requirement test_req {\n id: 1\n text: Hello\n risk: low\n verifymethod: test\n }\n element test_entity {\n type: simulation\n }\n test_entity - contains -> test_req\n test_entity - satisfies -> test_req",
    "flowchart LR\n A --> B\n A --> C\n A --> D\n A --> E\n A --> F\n linkStyle 0 stroke: transparent\n linkStyle 1 stroke: none\n linkStyle 2 stroke: #ffffff00\n linkStyle 3 stroke-dasharray:5 3\n linkStyle 4 stroke:green",
    'C4Context\nPerson(a,"a")\nSystem(b,"b")\nSystem(c,"c")\nSystem(d,"d")\nRel(a,b,"AB")\nRel(b,c,"BC")\nRel_Back(c,d,"CD")\nBiRel(a,d,"AD")\nUpdateRelStyle(a,d,$lineColor="#ffffff00")',
  ];
  await open(
    "symbols.md",
    diagrams.map((source) => "~~~mermaid\n" + source + "\n~~~").join("\n\n")
  );
  const containers = "document.querySelectorAll('.document-content .viewer-plugin--mermaid')";
  await driver.waitFor(`${containers}.length === ${diagrams.length}`);
  for (let i = 0; i < diagrams.length; i++) {
    const host = `${containers}[${i}]`;
    await driver.evaluate(`${host}.scrollIntoView({behavior:"instant", block:"center"})`);
    await driver.waitFor(`!!${host}.querySelector("svg")`);
  }
  const c4Edges = `[...document.querySelectorAll('.document-content svg[aria-roledescription="c4"] :is([marker-start], [marker-end])')]
    .map(e => [getComputedStyle(e).stroke, getComputedStyle(e).strokeWidth])`;
  const normal = await driver.evaluate(`(() => {
    const style = selector => getComputedStyle(document.querySelector(".document-content "+selector));
    const circle = style("marker.lollipop > circle");
    const dash = style(".flowchart-link[style*='stroke-dasharray']");
    return {
      c4: ${c4Edges},
      c4Label: style('svg[aria-roledescription="c4"] line + text tspan').fill,
      c4Foreground: style(".viewer-plugin--mermaid").color,
      lollipop: [circle.stroke, circle.fill],
      widths: [style(".erDiagram .relationshipLine").strokeWidth, style(".requirementDiagram .relationshipLine").strokeWidth],
      dashed: [dash.strokeWidth, dash.strokeDasharray],
    };
  })()`);
  assert.deepEqual(normal.lollipop, ["rgb(115, 141, 135)", "rgba(0, 0, 0, 0)"]);
  assert.deepEqual(normal.c4, [
    ...Array(3).fill(["rgb(115, 141, 135)", "2px"]),
    ["rgba(255, 255, 255, 0)", "1px"],
  ]);
  assert.equal(normal.c4Label, normal.c4Foreground);
  assert.deepEqual(normal.widths, ["1px", "1px"]);
  assert.deepEqual(normal.dashed, ["1px", "5px, 3px"]);

  for (const scheme of ["light", "dark"]) {
    await client.send("Emulation.setEmulatedMedia", {
      media: "screen",
      features: [
        { name: "forced-colors", value: "active" },
        { name: "prefers-color-scheme", value: scheme },
      ],
    });
    const active = await driver.evaluate(`(() => {
      const content = document.querySelector(".document-content");
      const fill = selector => getComputedStyle(content.querySelector(selector)).fill;
      const hidden = [...content.querySelectorAll(".flowchart-link")].slice(0, 3).map(edge => {
        const id = edge.getAttribute("marker-end").split("#")[1].split(")")[0];
        const tip = getComputedStyle(document.getElementById(id).firstElementChild);
        return [getComputedStyle(edge).stroke, tip.stroke, tip.fill];
      });
      return {hidden, c4: ${c4Edges}, number: [fill("text.sequenceNumber"), fill('marker[id$="-sequencenumber"] circle')],
        note: [fill("text.noteText"), fill("rect.note")]};
    })()`);
    assert.deepEqual(
      active.hidden,
      ["rgba(0, 0, 0, 0)", "none", "rgba(255, 255, 255, 0)"].map((value) => [value, value, value])
    );
    assert.ok(contrast(...active.number) >= 4.5);
    assert.deepEqual(active.note, active.number);
    assert.deepEqual(active.c4, [
      ...Array(3).fill([active.number[0], "1px"]),
      ["rgba(255, 255, 255, 0)", "1px"],
    ]);
  }
}

export async function verifyColorVisibility(driver, workDir) {
  await driver.evaluate("window.__e2e.resetSession()");
  const client = await driver.connect();
  const panels = await setPanels(driver, false, true, "notes");
  const previous = await settings(
    driver,
    "const {theme,codeTheme,showLineNumbers} = s.settings; return {theme,codeTheme,showLineNumbers};"
  );
  const open = async (name, text) => {
    const file = path.join(workDir, "fixtures", name);
    writeFileSync(file, text);
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
  };
  try {
    await resize(client, 1320, 900);
    await client.send("Emulation.setEmulatedMedia", {
      media: "screen",
      features: [{ name: "forced-colors", value: "none" }],
    });
    await settings(driver, "if(!s.settings.showLineNumbers) s.toggleLineNumbers()");
    await open(
      "numbers.md",
      [
        "~~~text\none\n\nthree\n~~~",
        '~~~typescript\n// 写真の時刻\nconst gap = 1;\nif (gap <= 1) console.log("場所を確認");\n~~~',
        '~~~html\n<!-- 観察 -->\n<time id="clock">12:30</time>\n~~~',
      ].join("\n\n")
    );
    await verifyCodeThemes(driver, client);
    await open(
      "markers.md",
      [
        "# Color",
        "**朝の光**が水面。",
        "[朝の光が水面に。](#color)舟を確認。舟を確認。",
        "記録。",
        "朝の`雲`が水面。",
        "~~~mermaid\nflowchart LR\nA --> B\nB --> C\nC ==> D\nD -.-> E\nlinkStyle 1 stroke:#ff0066,stroke-width:4px\n~~~",
      ].join("\n\n")
    );
    await driver.waitFor("!!document.querySelector('.mermaid-rendered .lightbox-trigger-button')", {
      timeoutMs: 30000,
    });
    const inlineWidth = await verifyArrows(driver, ".document-content");
    await driver.click(".mermaid-rendered .lightbox-trigger-button");
    await driver.waitFor(`!!document.querySelector('[role="dialog"] svg')`);
    const expandedWidth = await verifyArrows(driver, '[role="dialog"]');
    assert.ok(expandedWidth >= inlineWidth, "Opening the diagram must not shrink its arrows");
    await verifyLightboxBorder(driver);
    await driver.click('[role="dialog"] > button');
    await driver.waitFor(`!document.querySelector('[role="dialog"]')`);
    await verifyMarkers(driver, client);
    await verifyLinkUnderline(driver, client, open);
    await verifyWrappedLinkUnderline(driver, client, open);
    await verifyRepeatedQuotes(driver, client, open);
    await verifyDiagramSymbols(driver, client, open);
  } finally {
    try {
      await client.send("Emulation.setEmulatedMedia", { media: "", features: [] });
      await client.send("Emulation.clearDeviceMetricsOverride");
      await driver.evaluate("window.__e2e.resetSession()");
      await settings(
        driver,
        `const previous=${JSON.stringify(previous)};
        s.setTheme(previous.theme);
        s.setCodeTheme(previous.codeTheme);
        if(s.settings.showLineNumbers!==previous.showLineNumbers) s.toggleLineNumbers();`
      );
      await setPanels(driver, ...panels);
    } finally {
      client.close();
    }
  }
}

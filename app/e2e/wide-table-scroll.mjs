import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { pointer, press, setPanels } from "./focus-visibility.mjs";

const ALT = 1,
  CTRL = 2,
  SHIFT = 8;
const body = ".viewer-pane:last-child .markdown-body";
const paragraph = 'p[data-source-line="73"]';
const photo = "LAKE0614A0217";
const area = `${body} .table-scroll-area`;
const left = `${body} .table-scroll-bar button:first-child`;
const right = `${body} .table-scroll-bar button:last-child`;
const horizontal = `document.querySelector('${area}').scrollLeft`;
const visits = `(async () => {
  const { historyStore:h }=await import('/src/lib/stores/history.svelte.ts');
  return {ids:h.entries.map(entry=>entry.id),current:h.current.id};
})()`;

// 3-B と同じ文書で、表の実装に依存せずセルと次の段落の文字の位置を測る。
const measure = `(() => {
  const root = document.querySelector('${body}');
  const table = root.querySelector('table');
  const frame = root.getBoundingClientRect();
  const cell = table.rows[3].cells[5];
  const p = root.querySelector('${paragraph}');
  const text = new Range();
  text.selectNodeContents(cell);
  const id = text.getBoundingClientRect();
  const region = table.parentElement.getBoundingClientRect();
  text.setStart(p.firstChild, 0);
  text.setEnd(p.firstChild, 1);
  const first = text.getBoundingClientRect();
  const visible = r => r.left >= frame.left && r.right <= frame.left + root.clientWidth + 1 &&
    r.top >= frame.top && r.bottom <= frame.bottom;
  const head = table.tHead, heading=head.getBoundingClientRect();
  const aligned=[...head.rows[0].cells].every((th,i)=>Math.abs(th.getBoundingClientRect().left-
       table.rows[3].cells[i].getBoundingClientRect().left)<=1);
  return { x:root.scrollLeft, y:root.scrollTop, left:first.left-frame.left,
    first:text.toString(), title:cell.textContent,
    photoVisible:visible(id) && id.top>=heading.bottom-1 && id.left>=region.left-1 && id.right<=region.right+1,
    aligned, firstVisible:visible(first),
    other:document.querySelector('.markdown-body table').getBoundingClientRect().left,
    point:{ x:frame.left+root.clientWidth/2, y:id.top+id.height/2 } };
})()`;

function zoom(driver, value) {
  return driver.evaluate(`(async () => {
    const { settingsStore: s } = await import('/src/lib/stores/settings.svelte.ts');
    const previous = s.settings.contentZoom;
    s.setContentZoom(${value});
    return previous;
  })()`);
}

// 表全体は縦に収まっても、先頭だけが本文の上へ出ることがある。
async function verifyShortTable(driver, client, withHeader) {
  await driver.waitFor(`(() => {
    const area=document.querySelector('${area}');
    return !!area?.previousElementSibling && area.scrollWidth > area.clientWidth &&
      (area.parentElement.offsetHeight <= area.closest('.markdown-body').clientHeight)===${withHeader};
  })()`);
  const position = (selector, y) =>
    driver.evaluate(`(async () => {
      const root=document.querySelector('${body}'), area=root.querySelector('.table-scroll-area');
      const bar=area.previousElementSibling, frame=area.parentElement;
      const rect=el=>el.getBoundingClientRect();
      const top=el=>rect(el).top-rect(root).top-root.clientTop;
      root.scrollTop+=top(root.querySelector('${selector}')) - ${y};
      for(let i=0;i<4;i++) await new Promise(done=>requestAnimationFrame(done));
      const last=area.querySelector('tbody tr:last-child');
      const head=area.querySelector('thead');
      return {bar:top(bar), bottom:top(bar)+rect(bar).height, first:top(frame),
        head:top(head),headEnd:top(head)+rect(head).height,
        last:top(last), scrollbar:top(area)+area.clientHeight, paragraph:top(frame.nextElementSibling),
        height:root.clientHeight, count:frame.querySelectorAll('.table-scroll-bar').length};
    })()`);
  const before = await position(".table-scroll-area", 110);
  assert.ok(before.bar > 0 && Math.abs(before.bar - before.first) <= 1);
  const reading = await position("tbody tr:nth-child(3)", withHeader ? 180 : 85);
  assert.equal(reading.count, 1);
  assert.ok(reading.first < 0 && Math.abs(reading.bar) <= 1);
  if (withHeader) {
    assert.ok(reading.paragraph < reading.height);
    assert.ok(Math.abs(reading.head - reading.bottom) <= 1);
  } else assert.ok(reading.headEnd < 0);
  const start = await driver.evaluate(measure);
  assert.equal(start.photoVisible, false);
  await pointer(driver, client, right, "click");
  await driver.waitFor(`(${measure}).photoVisible`);
  const shifted = await driver.evaluate(measure);
  assert.equal(shifted.y, start.y);
  assert.ok(shifted.aligned && start.aligned);
  await pointer(driver, client, left, "click");
  await driver.waitFor(`${horizontal} === 0`);
  const end = await position("tbody tr:last-child", 20);
  assert.ok(end.bar < 0 && Math.abs((withHeader ? end.headEnd : end.bottom) - end.last) <= 1);
  if (withHeader) assert.ok(Math.abs(end.bottom - end.head) <= 1);
  const after = await position(paragraph, 55);
  assert.ok(
    after.bottom <= 0 &&
      after.headEnd <= 0 &&
      after.scrollbar > 0 &&
      after.scrollbar < after.paragraph
  );
  const back = await position("table", -90);
  assert.ok(Math.abs(back.bar) <= 1 && back.count === 1);
  if (withHeader) assert.ok(Math.abs(back.bottom - back.head) <= 1);
}

async function verifyParagraph(driver, client) {
  await driver.evaluate(`(() => {
    const root = document.querySelector('${body}');
    const row = root.querySelector('table').rows[3];
    root.scrollTop += row.getBoundingClientRect().top - root.getBoundingClientRect().top - 85;
  })()`);
  const before = await driver.evaluate(measure);
  assert.equal(before.title, photo);
  assert.equal(before.photoVisible, false);
  const wheel = (deltaX, deltaY) =>
    client.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      ...before.point,
      deltaX,
      deltaY,
    });
  await wheel(1200, 0);
  await driver.waitFor(`(${measure}).photoVisible`);
  const atEnd = await driver.evaluate(measure);
  assert.ok(Math.abs(before.y - atEnd.y) <= 1 && Math.abs(before.other - atEnd.other) <= 1);
  await wheel(0, 390);
  await driver.waitFor(`(${measure}).y > ${before.y + 350}`);
  const after = await driver.evaluate(measure);
  assert.equal(after.first, "石");
  assert.ok(
    after.firstVisible && Math.abs(after.left - before.left) <= 1,
    `段落の先頭「石」の位置 ${before.left} → ${after.left}`
  );
  assert.equal(after.x, 0);
  await wheel(0, -390);
  await driver.waitFor(`(${measure}).photoVisible && Math.abs((${measure}).y-${before.y}) <= 1`);
}

async function verifyControls(driver, client) {
  const before = await driver.evaluate(visits);
  const y = await driver.evaluate(`(${measure}).y`);
  const focus = (selector) => driver.waitFor(`document.activeElement.matches('${selector}')`);
  await pointer(driver, client, left, "click");
  await press(client, "ArrowLeft", 37);
  await driver.waitFor(`${horizontal}===0`);
  await focus(left);
  await press(client, "Tab", 9);
  await focus(right);
  await press(client, "Enter", 13);
  await driver.waitFor(
    `Math.abs(${horizontal}-document.querySelector('${area}').clientWidth*0.8)<=1`
  );
  await press(client, " ", 32, 0, "Space");
  await focus(`${right}[aria-disabled=true]`);
  await driver.waitFor(`(${measure}).photoVisible`);
  assert.ok(Math.abs((await driver.evaluate(measure)).y - y) <= 1);
  await press(client, "Tab", 9);
  await focus(area);
  assert.equal(
    await driver.evaluate("getComputedStyle(document.activeElement).outlineWidth"),
    "2px"
  );
  const end = await driver.evaluate(horizontal);
  await press(client, "ArrowLeft", 37);
  await driver.waitFor(`${horizontal} < ${end}`);
  await press(client, "Tab", 9, SHIFT);
  await focus(right);
  await press(client, "ArrowLeft", 37);
  await press(client, "ArrowLeft", 37);
  await driver.waitFor(`${horizontal}===0`);
  assert.deepEqual(await driver.evaluate(visits), before);
}

async function verifySearch(driver, client) {
  // 直前のテストで「注釈」が選ばれている場合も、右ペインの目次から読み始める。
  const heading = '.outline-entry[title="朝の記録表"]';
  await driver.evaluate(
    "import('/src/lib/actions/panels.svelte.ts').then(({panels})=>panels.selectToc('toc'))"
  );
  await driver.waitFor(`!!document.querySelector('${heading}')`);
  await pointer(driver, client, heading, "click");
  await driver.waitFor(
    `document.activeElement.matches('${body} h2[data-logical-id="朝の記録表"]')`
  );
  const origin = await driver.evaluate(measure);
  const before = await driver.evaluate(visits);
  await press(client, "Tab", 9);
  await driver.waitFor(`document.activeElement.matches('${right}')`);
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor("document.activeElement.matches('.find-panel input')");
  await client.send("Input.insertText", { text: photo });
  await driver.waitFor(`(() => {
    const root = document.querySelector('${body}');
    const current=root.querySelector('.search-match-current');
    if(current?.textContent!=='${photo}' || !(${measure}).photoVisible) return false;
    const a=current.getBoundingClientRect(), b=root.getBoundingClientRect();
    return Math.abs((a.top+a.bottom-b.top-b.bottom)/2)<=2;
  })()`);
  assert.ok(await driver.evaluate("document.activeElement.matches('.find-panel input')"));
  await press(client, "Escape", 27);
  await driver.waitFor("!document.querySelector('.find-panel')");
  const after = await driver.evaluate(visits);
  assert.notEqual(after.current, before.current);
  assert.equal(after.ids[after.ids.indexOf(after.current) - 1], before.current);
  const hit = await driver.evaluate(measure);
  const column = await driver.evaluate(horizontal);
  for (const [key, code, y] of [
    ["ArrowLeft", 37, origin.y],
    ["ArrowRight", 39, hit.y],
  ]) {
    await press(client, key, code, ALT);
    await driver.waitFor(
      `document.activeElement.matches('${body}') && Math.abs((${measure}).y-${y})<=2`
    );
    assert.equal(await driver.evaluate(horizontal), column);
  }
}

// イベントをボタンに直接送ると、親の pointer-events や inert によるすり抜けを検出できない。
async function verifyTableLinks(driver, client, directory) {
  const file = path.join(directory, "linked-tables.md");
  const long = "column_".repeat(24);
  const table = `<table><tr><td>左</td><td>${long}</td></tr></table>`;
  const row = `<tr><td>${long}</td><td>右</td></tr>`;
  writeFileSync(
    file,
    [
      "[セルへ](#cell)",
      `<div><a href="#other"><div style="pointer-events:none;interactivity:inherit">${table}</div></a></div>`,
      `<div><a href="#other"><div inert>${table}</div></a></div>`,
      `<div><a href="#other"><div style="--mode:inert;interactivity:var(--mode)"><div style="interactivity:auto">${table}</div></div></a></div>`,
      "<blockquote><table><tr><td>短い表</td></tr></table></blockquote>",
      `<table>${row.repeat(12)}<tr><td>途中</td><td id="cell">到着</td></tr>${row.repeat(12)}</table>`,
      "## Other",
      "![本](book.png)",
    ].join("\n\n")
  );
  await driver.evaluate(
    `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
  );
  const button = '.markdown-body a[href="#other"] .table-scroll-bar button:last-child';
  await driver.waitFor(`!!document.querySelector('${button}')`);
  const hit = await driver.evaluate(`(() => {
    const root=document.querySelector('.markdown-body');
    const b=root.querySelector('${button}'), box=b.getBoundingClientRect();
    for(const a of root.querySelectorAll('a[href="#other"]')) {
      a.addEventListener("click",e=>{
        e.preventDefault();
        e.stopPropagation();
        a.dataset.activated="true";
      });
    }
    const inertParents=[root.querySelector("[inert]")];
    if (CSS.supports("interactivity","inert")) inertParents.push(root.querySelector('[style*="--mode"]'));
    return {
      button:b.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),
      cell:getComputedStyle(root.querySelector("td")).pointerEvents,
      inert:inertParents.some(el=>el.querySelector("button,[tabindex]") ||
        getComputedStyle(el.querySelector(".table-scroll-area")).overflowX!=="hidden"),
      margin:getComputedStyle(root.querySelector("blockquote > :last-child")).marginBottom
    };
  })()`);
  assert.deepEqual(hit, { button: true, cell: "none", inert: false, margin: "0px" });
  await pointer(driver, client, button, "click");
  await driver.waitFor("document.querySelector('.table-scroll-area').scrollLeft>0");
  assert.equal(await driver.evaluate("!!document.querySelector('a[data-activated]')"), false);
  await pointer(driver, client, '.markdown-body a[href="#cell"]', "click");
  await driver.waitFor(`(()=>{
    const cell=document.querySelector('[data-logical-id="cell"]');
    const view=cell.closest('.table-scroll-area');
    const bar=view.previousElementSibling.getBoundingClientRect();
    const r=cell.getBoundingClientRect(), body=cell.closest('.markdown-body').getBoundingClientRect();
    return r.top>=bar.bottom && r.top<=bar.bottom+5 && r.bottom<body.bottom &&
      r.right<=view.getBoundingClientRect().right+1 && r.left>=view.getBoundingClientRect().left-1;
  })()`);

  // ライトボックスの一時的な inert を文書に書かれた無効指定と取り違えない。
  const firstArea = "document.querySelector('.table-scroll-area')";
  const before = await driver.evaluate(`[${firstArea}.clientWidth,${firstArea}.scrollLeft]`);
  await driver.waitFor("document.querySelector('.markdown-body img')?.naturalWidth > 0");
  await driver.click(".markdown-body .lightbox-trigger-button");
  await driver.waitFor("!!document.querySelector('[inert] .markdown-body')");
  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 640,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await driver.waitFor(`${firstArea}.clientWidth < ${before[0]}`);
  await driver.evaluate(
    "new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))"
  );
  await press(client, "Escape", 27);
  await driver.waitFor(`!document.querySelector('[inert] .markdown-body') && !!document.querySelector('${button}') &&
    ${firstArea}.scrollLeft===${before[1]} && getComputedStyle(${firstArea}).overflowX==='auto'`);
}

export async function verifyWideTable(driver, workDir) {
  const directory = path.join(workDir, "wide-table");
  mkdirSync(directory);
  for (const name of ["field-notes.md", "book.png"])
    copyFileSync(
      new URL(`../../docs/accessibility/stage-c/${name}`, import.meta.url),
      path.join(directory, name)
    );
  const source = JSON.stringify(path.join(directory, "field-notes.md").replaceAll("\\", "/"));
  const client = await driver.connect();
  const previous = await setPanels(driver, false, false);
  const previousZoom = await zoom(driver, 100);
  const resize = (width, height) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  try {
    await resize(450, 1080);
    await driver.evaluate("window.__e2e.resetSession()");
    await driver.evaluate(`window.__e2e.openMarkdownFile(${source})`);
    await driver.waitFor("document.querySelector('.markdown-body img')?.naturalWidth > 0");
    await verifyShortTable(driver, client, true);
    await resize(450, 500);
    await verifyShortTable(driver, client, false);
    await resize(700, 800);
    await zoom(driver, 200);
    await press(client, "\\", 220, CTRL, "Backslash");
    await driver.waitFor(`document.querySelectorAll('.markdown-body table').length === 2 &&
      document.querySelector('${body} img')?.naturalWidth > 0`);
    await verifyParagraph(driver, client);
    await verifyControls(driver, client);
    await verifySearch(driver, client);
    await press(client, "\\", 220, CTRL | SHIFT, "Backslash");
    await driver.waitFor("document.querySelectorAll('.viewer-pane').length===1");
    await zoom(driver, 120);
    await verifyTableLinks(driver, client, directory);
  } finally {
    try {
      await driver.evaluate("window.__e2e.resetSession()");
      await zoom(driver, previousZoom);
      await client.send("Emulation.clearDeviceMetricsOverride");
      await setPanels(driver, ...previous);
    } finally {
      client.close();
    }
  }
}

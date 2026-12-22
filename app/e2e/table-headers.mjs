import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { press, pointer, setPanels } from "./focus-visibility.mjs";

const CTRL = 2,
  SHIFT = 8,
  ALT = 1;
const root = ".viewer-pane:last-child .markdown-body";
const state = `(() => [...document.querySelectorAll('.markdown-body')].map(body=>{
  const table = body.querySelector('table');
  if (!table?.tHead || !table.tBodies[0]?.rows[31]) return {};
  const area = table.parentElement, bar = area.previousElementSibling, head = table.tHead;
  const rect = e=>e.getBoundingClientRect();
  const origin = rect(body).top + body.clientTop;
  const focused = document.activeElement;
  const hit = head.querySelector('.search-match-current');
  return {
    scroll:body.scrollTop, left:area.scrollLeft,
    bar:bar?rect(bar).bottom-origin:0,
    head:rect(head).top-origin, bottom:rect(head).bottom-origin,
    line:rect(table.tBodies[0].rows[11]).top-rect(head).bottom,
    match:body.querySelector('.search-match-current')?.textContent,
    focus:focused?.closest('td') && body.contains(focused) ? rect(focused).top-rect(head).bottom:null,
    headerCount:table.querySelectorAll('thead').length,
    lastVisible:!!hit && rect(hit).left>=rect(area).left-1 && rect(hit).right<=rect(area).right+1 &&
      rect(hit).top>=rect(head).top-1 && rect(hit).bottom<=rect(head).bottom+1,
    aligned:Math.abs(rect(head.rows[0].cells[2]).left-rect(table.tBodies[0].rows[11].cells[2]).left)<=1,
    end:rect(table.tBodies[0].rows[41]).top-origin,
    height:body.clientHeight
  };
}))()`;
const visits = `(async () => {
  const { historyStore:h }=await import('/src/lib/stores/history.svelte.ts');
  return h.entries.map(entry=>entry.id);
})()`;
const candidate = `(async()=>{
  const {historyCandidate:get}=await import('/src/lib/actions/history-actions.ts');
  return [get(-1)?.entry.id??null,get(1)?.entry.id??null];
})()`;

function documentText() {
  const rows = Array.from({ length: 42 }, (_, i) =>
    `<tr><td>観測${i}</td>
  <td${i === 21 ? ' id="row"' : ""}>${i === 11 ? '<a href="#row">詳細</a>' : i === 31 ? "照合済み" : "晴れ"}</td>
  <td>番号${i}</td></tr>`.replaceAll("\n", "")
  );
  return [
    "# 観察",
    "",
    '<table style="min-width:640px"><thead><tr>',
    '<th scope="col"><a href="#row">手帳</a></th><th>観測記録</th><th>撮影照合番号</th>',
    "</tr></thead><tbody>",
    ...rows,
    "</tbody></table>",
    "",
    "次の段落。\n\n".repeat(20),
  ].join("\n");
}

// DOM の挿入直後は初回スクロールの復元が予約されている。
async function waitForReading(driver, ready) {
  await driver.waitFor(ready);
  await driver.evaluate(`(async()=>{
    await document.fonts.ready;
    for(let i=0;i<3;i++) await new Promise(done=>requestAnimationFrame(done));
  })()`);
}

async function position(driver, row, y) {
  await driver.evaluate(`(async()=>{
    const body=document.querySelector('${root}'), t=body.querySelector('table');
    body.scrollTop+=t.tBodies[0].rows[${row}].getBoundingClientRect().top -
      body.getBoundingClientRect().top - body.clientTop - (${y});
    for(let i=0;i<5;i++)await new Promise(done=>requestAnimationFrame(done));
  })()`);
}

// WebView2 が公開する読み順を各親の childIds からたどる。
async function accessibleCells(client) {
  const { nodes } = await client.send("Accessibility.getFullAXTree");
  const tables = nodes.filter((n) => !n.ignored && n.role.value === "table");
  assert.equal(tables.length, 1);
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const cells = [];
  function visit(node) {
    if (!node.ignored && ["columnheader", "cell"].includes(node.role.value)) {
      cells.push([node.role.value, node.name.value]);
    }
    for (const id of node.childIds ?? []) visit(byId.get(id));
  }
  visit(tables[0]);
  return cells;
}

async function search(driver, client, word) {
  await press(client, "f", 70, CTRL, "KeyF");
  await driver.waitFor("document.activeElement.matches('.find-panel input')");
  await press(client, "a", 65, CTRL, "KeyA");
  await client.send("Input.insertText", { text: word });
  await driver.waitFor(`(${state}).at(-1)?.match===${JSON.stringify(word)}`);
}

// 検索欄の開閉で 1/3 の境界をまたいでも候補と確定後の訪問 ID が一致する。
async function verifyBoundary(driver, client) {
  await press(client, "ArrowLeft", 37, ALT);
  await driver.waitFor(`(${candidate}).then(v=>v[1]!==null)`);
  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 1050,
    height: 713,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await driver.waitFor(`(${state})[1].height===600`);
  for (const [height, follow] of [
    [154, true],
    [154.25, false],
    [154, true],
  ]) {
    await driver.evaluate(`document.querySelector('${root} thead tr').style.height="${height}px"`);
    await position(driver, 11, "203");
    const current = (await driver.evaluate(state))[1];
    assert.equal(current.bar, 46);
    assert.equal(current.bottom - current.head, height);
    assert.equal(Math.abs(current.head - current.bar) <= 1, follow);
  }
  const start = (await driver.evaluate(state))[1];
  const ids = await driver.evaluate(visits);
  const [back, forward] = await driver.evaluate(candidate);
  for (const returnToStart of [true, false]) {
    await search(driver, client, "照合済み");
    await driver.waitFor(`(()=>{
      const body=document.querySelector('${root}');
      const hit=body.querySelector('.search-match-current').getBoundingClientRect();
      return body.querySelector('thead').getBoundingClientRect().bottom<body.getBoundingClientRect().top &&
        Math.abs((hit.top+hit.bottom)/2-body.getBoundingClientRect().top-body.clientHeight/2)<2;
    })()`);
    if (returnToStart) {
      await driver.evaluate(`document.querySelector('${root}').scrollTop=${start.scroll}`);
      await driver.waitFor(`(${candidate}).then(v=>v[0]===${back})`);
    } else await driver.waitFor(`(${candidate}).then(v=>v[0]!==${back})`);
    const beforeClose = await driver.evaluate(candidate);
    await press(client, "Escape", 27);
    await driver.waitFor(
      `!document.querySelector('.find-panel') && Math.abs((${state})[1].head-46)<=1`
    );
    assert.deepEqual(await driver.evaluate(candidate), beforeClose);
    assert.equal(beforeClose[1], forward);
    const after = await driver.evaluate(visits);
    if (returnToStart) assert.deepEqual(after, ids);
    else assert.equal(after.length, ids.length + 1);
  }
}

// 透明な td の下地と、見えない見出しがデータ行のクリックを奪わないことを実画面で調べる。
async function verifyHeaderHitTest(driver, client, workDir) {
  const pathName = path.join(workDir, "table-heading-style.md");
  const cases = [
    { style: "background:transparent", pin: true },
    { style: "--muted:0 0% 0% / 0", pin: true },
    { style: "transition:background-color 30s", pin: false },
    { style: "transition-delay:30s!important", pin: false },
    { style: "filter:opacity(0)", pin: false },
    { style: "mask-image:linear-gradient(transparent,transparent)", pin: false },
  ];
  const tables = cases.map(
    ({ style }, i) =>
      `<table><thead style="${style}"><tr><td><a href="#label">列名${i}</a></td></tr></thead>` +
      `<tbody>${"<tr><td><a href='#value'>行の値</a></td></tr>".repeat(24)}</tbody></table>`
  );
  writeFileSync(
    pathName,
    ["# 表", ...tables, "## label", "## value", "段落\n\n".repeat(20)].join("\n\n")
  );
  await driver.evaluate("window.__e2e.resetSession()");
  await driver.evaluate(
    `window.__e2e.openMarkdownFile(${JSON.stringify(pathName.replaceAll("\\", "/"))})`
  );
  await waitForReading(
    driver,
    `document.querySelectorAll('.markdown-body .table-scroll-area table').length===${cases.length}`
  );
  for (const [i, { pin, style }] of cases.entries()) {
    const result = await driver.evaluate(`(async()=>{
      const body=document.querySelector('.markdown-body'),table=body.querySelectorAll('table')[${i}];
      const row=table.rows[10],head=table.tHead;
      const rect=e=>e.getBoundingClientRect(),top=e=>rect(e).top-rect(body).top-body.clientTop;
      body.scrollTop+=top(row);
      for(let n=0;n<6;n++)await new Promise(done=>requestAnimationFrame(done));
      const point=rect(row.querySelector('a'));
      const x=point.left+5, y=point.top+point.height/2;
      body.addEventListener('click',event=>{
        event.preventDefault();
        event.stopImmediatePropagation();
        body.dataset.clicked=event.target.closest('a')?.getAttribute('href')??"";
      },{capture:true,once:true});
      delete body.dataset.clicked;
      return { x,y,top:top(head),bg:getComputedStyle(head).backgroundColor };
    })()`);
    if (pin) {
      assert.ok(Math.abs(result.top) <= 1, style);
      assert.match(result.bg, /^rgb\(/, style);
    } else assert.ok(result.top < 0, style);
    const { x, y } = result;
    for (const type of ["mousePressed", "mouseReleased"])
      await client.send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: "left",
        buttons: type === "mousePressed" ? 1 : 0,
        clickCount: 1,
      });
    assert.equal(
      await driver.evaluate("document.querySelector('.markdown-body').dataset.clicked"),
      pin ? "#label" : "#value",
      style
    );
  }
}

// 開いた文書の表、リンク、履歴を実際のキー入力でたどる。
export async function verifyTableHeaders(driver, workDir) {
  const file = path.join(workDir, "sticky-headings.md");
  writeFileSync(file, documentText());
  const client = await driver.connect();
  const previous = await setPanels(driver, false, false);
  const zoom = async (value) =>
    driver.evaluate(`(async()=>{
    const {settingsStore:s}=await import('/src/lib/stores/settings.svelte.ts');
    const old=s.settings.contentZoom;s.setContentZoom(${value});return old;
  })()`);
  const oldZoom = await zoom(100);
  const read = async () => (await driver.evaluate(state)).at(-1);
  try {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1050,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await driver.evaluate("window.__e2e.resetSession()");
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
    await waitForReading(
      driver,
      `document.querySelectorAll('${root} .table-scroll-area tbody tr').length===42`
    );
    const expected = await driver.evaluate(`Array.from(
      document.querySelectorAll('${root} table :is(th, td)'),
      cell => [cell.matches('th') ? 'columnheader' : 'cell', cell.textContent.trim()]
    )`);
    assert.deepEqual(
      expected.filter(([role]) => role === "columnheader"),
      [
        ["columnheader", "手帳"],
        ["columnheader", "観測記録"],
        ["columnheader", "撮影照合番号"],
      ]
    );
    assert.equal(expected.filter(([role]) => role === "cell").length, 42 * 3);
    assert.deepEqual(await accessibleCells(client), expected, "追従前の列名とセルの順序");
    await position(driver, 11, "t.tHead.getBoundingClientRect().height+3");
    const normal = await read();
    assert.equal(normal.bar, 0);
    assert.ok(
      Math.abs(normal.head) <= 1 && Math.abs(normal.line - 3) <= 1 && normal.headerCount === 1
    );
    assert.deepEqual(await accessibleCells(client), expected, "追従中の列名とセルの順序");
    await position(driver, 41, 20);
    const end = await read();
    assert.ok(Math.abs(end.bottom - end.end) <= 1 && end.head < 0);
    await position(driver, 11, "t.tHead.getBoundingClientRect().height+3");
    await driver.evaluate(`document.querySelector('${root} thead a').focus({preventScroll:true})`);
    await press(client, "Tab", 9);
    await driver.waitFor(`(${state})[0].focus>=3`);
    await press(client, "Tab", 9, SHIFT);
    await driver.waitFor(`document.activeElement.matches('${root} thead a')`);
    await pointer(driver, client, root + " thead a", "click");
    await driver.waitFor(`(()=>{
      const body=document.querySelector('${root}');
      const d=body.querySelector('td[data-logical-id=row]').getBoundingClientRect().top-
        body.querySelector('thead').getBoundingClientRect().bottom;
      return d>=3&&d<=5;
    })()`);
    await position(driver, 11, "t.tHead.getBoundingClientRect().height+3");
    await press(client, "\\", 220, CTRL, "Backslash");
    await driver.waitFor(`(${state}).length===2 && (${state}).every(s=>s.bar>0 &&
      Math.abs(s.bar-s.head)<=1 && Math.abs(s.line-3)<24 && s.headerCount===1)`);
    const before = await driver.evaluate(state);
    const ids = await driver.evaluate(visits);
    await search(driver, client, "撮影照合番号");
    await driver.waitFor(`(${state})[1].lastVisible && (${state})[1].left>0`);
    const hit = await read();
    assert.ok(hit.aligned && Math.abs(hit.scroll - before[1].scroll) <= 1);
    assert.ok(await driver.evaluate("document.activeElement.matches('.find-panel input')"));
    // 強制カラーでも追従中のセル罫線とフォーカス枠を区別できる。
    try {
      await client.send("Emulation.setEmulatedMedia", {
        features: [{ name: "forced-colors", value: "active" }],
      });
      await press(client, "F6", 117);
      await driver.waitFor(`matchMedia('(forced-colors: active)').matches &&
        document.activeElement.matches('${root} th') &&
        document.activeElement.textContent === '撮影照合番号' &&
        getComputedStyle(document.activeElement).outlineWidth === '2px' &&
        getComputedStyle(document.activeElement.previousElementSibling).outlineWidth === '1px'`);
      assert.equal((await read()).left, hit.left);
    } finally {
      await client.send("Emulation.setEmulatedMedia", { media: "", features: [] });
    }
    await press(client, "f", 70, CTRL, "KeyF");
    await driver.waitFor("document.activeElement.matches('.find-panel input')");
    await press(client, "Escape", 27);
    await driver.waitFor("!document.querySelector('.find-panel')");
    assert.deepEqual(await driver.evaluate(visits), ids);
    assert.equal((await driver.evaluate(state))[0].left, before[0].left);
    await search(driver, client, "照合済み");
    await driver.waitFor(`(()=>{
      const body=document.querySelector('${root}');
      const hit=body.querySelector('.search-match-current').getBoundingClientRect();
      return Math.abs((hit.top+hit.bottom)/2-body.getBoundingClientRect().top-body.clientHeight/2)<2;
    })()`);
    await press(client, "Escape", 27);
    await driver.waitFor("!document.querySelector('.find-panel')");
    const afterSearch = await driver.evaluate(visits);
    assert.equal(afterSearch.length, ids.length + 1);
    const moved = await read();
    // 座標の復元に続いて履歴が確定する。次のキーは実際に戻る・進む候補が切り替わってから送る。
    await press(client, "ArrowLeft", 37, ALT);
    await driver.waitFor(`Math.abs((${state})[1].line-3)<24`);
    await driver.waitFor(`(${candidate}).then(v=>v[1]===${afterSearch.at(-1)})`);
    await press(client, "ArrowRight", 39, ALT);
    await driver.waitFor(`Math.abs((${state})[1].scroll-${moved.scroll})<=2`);
    await driver.waitFor(`(${candidate}).then(v=>v[0]===${ids.at(-1)})`);
    const unchanged = (await driver.evaluate(state))[0];
    assert.ok(
      Math.abs(unchanged.scroll - before[0].scroll) <= 1 && unchanged.left === before[0].left
    );
    await verifyBoundary(driver, client);
    await verifyHeaderHitTest(driver, client, workDir);
  } finally {
    try {
      await driver.evaluate("window.__e2e.resetSession()");
      await zoom(oldZoom);
      await client.send("Emulation.clearDeviceMetricsOverride");
      await setPanels(driver, ...previous);
    } finally {
      client.close();
    }
  }
}

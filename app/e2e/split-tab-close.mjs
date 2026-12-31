import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { clickPaletteCommand, pointer, press, setPanels } from "./focus-visibility.mjs";

export async function verifySplitTabClose(driver, workDir) {
  const client = await driver.connect();
  const previous = await setPanels(driver, true, false);
  const resize = (width) =>
    client.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 700,
      deviceScaleFactor: 1,
      mobile: false,
    });
  const click = (selector) => pointer(driver, client, selector, "click");
  const west = "湖の観察記録・西岸.md";
  const east = "湖の観察記録・東岸.md";
  async function open(name) {
    const file = path.join(workDir, "fixtures", name);
    writeFileSync(file, `# ${name}\n\n` + "湖の記録。\n\n".repeat(80));
    await driver.evaluate(
      `window.__e2e.openMarkdownFile(${JSON.stringify(file.replaceAll("\\", "/"))})`
    );
    await driver.waitFor(`document.querySelector('.markdown-body h1')?.textContent === '${name}'`);
  }

  // 見かけの矩形だけでなく、固定操作と重ならず狙ったボタンに届くかを調べる。
  const check = (left, width) =>
    driver.waitFor(`(()=>{
    if(innerWidth!==${width})return false;
    const tabs=[...document.querySelectorAll('.viewer-pane .active-tab')];
    return tabs.length===2 && tabs.every((tab,i)=>{
      const name=i===0?'${left}':'${west}';
      const close=tab.querySelector('button[aria-label="タブを閉じる"]');
      const label=tab.querySelector('.truncate');
      if(!close || tab.ariaLabel!==name || !label.textContent.endsWith(name.slice(-5)))return false;
      // 計測前の原文が CSS で末尾省略されている間は、文字列が一致しても待つ。
      const text=new Range();
      text.selectNodeContents(label.querySelector('span'));
      if(text.getBoundingClientRect().right>label.getBoundingClientRect().right+1)return false;
      const bar=tab.parentElement.getBoundingClientRect(), r=close.getBoundingClientRect();
      if(tab.getBoundingClientRect().width>bar.width || r.width!==24 || r.height!==24 ||
         r.left<bar.left || r.right>bar.right || r.top<bar.top || r.bottom>bar.bottom)return false;
      // 角丸の外側を避け、中央と各辺のすぐ内側を確認する。
      return [[12,12],[1,12],[23,12],[12,1],[12,23],[4,4],[20,20]].every(([x,y])=>
        document.elementFromPoint(r.left+x,r.top+y)?.closest('button')===close);
    });
  })()`);
  try {
    await driver.evaluate("window.__e2e.resetSession()");
    await resize(1200);
    await open(west);
    await open(east);
    await click("[data-tab-drag-handle]");
    await driver.waitFor(`document.querySelector('.active-tab')?.ariaLabel === '${west}'`);
    await click('button[aria-label="左右に分割"]');
    await check(west, 1200);
    for (const width of [900, 880, 860, 843]) {
      await resize(width);
      await check(west, width);
    }
    const bar = "document.querySelector('.active-tab').parentElement";
    await driver.waitFor(`${bar}.clientWidth===189`);
    await click("[data-tab-drag-handle]");
    await press(client, "Tab", 9);
    await driver.waitFor("document.activeElement.matches('.tab-pin:focus-visible')");
    await press(client, "Tab", 9, 2);
    await check(east, 843);
    await driver.waitFor("document.activeElement.matches('.active-tab [data-tab-drag-handle]')");
    for (let i = 0; i < 3; i++) await press(client, "Tab", 9);
    await driver.waitFor(
      "document.activeElement.matches('button[aria-label=ファイルを開く]:focus-visible')"
    );
    await press(client, "Tab", 9, 2);
    await check(west, 843);
    await driver.waitFor("document.activeElement.matches('.active-tab [data-tab-drag-handle]')");
    await press(client, "Tab", 9, 2);
    await check(east, 843);
    // 別のタブを探す横送りを引き戻さず、次の幅変更では再び選択タブを見せる。
    await driver.evaluate(`${bar}.scrollLeft=12`);
    await driver.evaluate(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))"
    );
    assert.equal(await driver.evaluate(`${bar}.scrollLeft`), 12);
    await resize(880);
    await check(east, 880);
    await resize(843);
    await check(east, 843);
    // 名前が途中まで見える位置で同じタブを選び直す。閉じる位置に移っても誤実行しない。
    await driver.evaluate(`${bar}.scrollLeft=81`);
    await click(".active-tab [data-tab-drag-handle]");
    await check(east, 843);
    assert.equal(await driver.evaluate("document.querySelectorAll('[data-tab-id]').length"), 3);
    await press(client, "Tab", 9, 10);
    await check(west, 843);
    await click('.pane-active .active-tab button[aria-label="タブを閉じる"]');
    await check(east, 843);
    await driver.waitFor("document.querySelectorAll('[data-tab-id]').length===2");
    await clickPaletteCommand(driver, client, "tab.reopenClosed");
    await driver.waitFor(
      "document.querySelectorAll('[data-tab-id]').length===3 && !document.querySelector('#picker-results')"
    );
    await check(west, 843);
    await press(client, "F6", 117);
    await driver.waitFor("document.activeElement.matches('.pane-active .markdown-body h1')");
    await press(client, "PageDown", 34);
    await driver.waitFor("document.querySelector('.pane-active .markdown-body').scrollTop>0");
    assert.equal(
      await driver.evaluate(
        "document.querySelector('.viewer-pane:not(.pane-active) .markdown-body').scrollTop"
      ),
      0
    );

    // 非選択タブのメニューと同じ処理を実行。サイズ監視の初回通知後も移動先が見える。
    const moved = await driver.evaluate(`(async()=>{
      const {reorderTab}=await import('/src/lib/actions/tab-reorder.ts');
      const pane=document.querySelector('.pane-active');
      const tab=pane.querySelector('[data-tab-id]:not(.active-tab)');
      const row=tab.parentElement;
      reorderTab(tab===row.firstElementChild?'moveToEnd':'moveToStart',pane.dataset.paneId,tab.dataset.tabId);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const r=tab.getBoundingClientRect(),bounds=row.getBoundingClientRect();
      return [pane.querySelector('.active-tab').ariaLabel,r.left>=bounds.left && r.right<=bounds.right];
    })()`);
    assert.deepEqual(moved, [west, true]);

    // 移動元の別のタブにフォーカスを置いたまま、選択タブを右へ送る。
    await open("南岸.md");
    await driver.evaluate(
      `document.querySelector('.pane-active [data-tab-id][aria-label="${east}"] .tab-pin').focus()`
    );
    await press(client, "p", 80, 10, "KeyP");
    await driver.waitFor("document.activeElement.matches('input[aria-controls=picker-results]')");
    await client.send("Input.insertText", { text: "view.moveTabOther" });
    await driver.waitFor(
      "document.querySelector('.picker-result-detail')?.textContent==='view.moveTabOther'"
    );
    await press(client, "Enter", 13);
    await driver.waitFor(
      "document.querySelector('.pane-active[aria-label=右ペイン] .active-tab')?.ariaLabel==='南岸.md' && document.activeElement.matches('.pane-active .markdown-body')"
    );
    await press(client, "w", 87, 2, "KeyW");
    await driver.waitFor("!document.querySelector('[data-tab-id][aria-label=\"南岸.md\"]')");
    await check(west, 843);
  } finally {
    try {
      await client.send("Emulation.clearDeviceMetricsOverride");
      await driver.evaluate("window.__e2e.resetSession()");
      await setPanels(driver, ...previous);
    } finally {
      client.close();
    }
  }
}

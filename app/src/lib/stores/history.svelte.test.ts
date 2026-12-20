import { describe, it, expect, beforeEach } from "vitest";
import { createHistoryStore, type Direction } from "./history.svelte";
import type { Tab } from "$lib/types";

const tab = (path: string): Tab => ({ id: path, path, title: path });
const location = (top: number) => ({ revision: 1, position: { top, heading: "h" + top } });

describe("historyStore", () => {
  let store: ReturnType<typeof createHistoryStore>;

  function record(path: string) {
    store.record(tab(path));
  }
  const paths = () => store.entries.map((entry) => entry.path);
  function step(d: Direction, missing = false) {
    const dest = store.peek(d, []);
    if (!dest) return null;
    const travel = store.begin(dest, d, () => true);
    if (missing) store.missing(travel);
    else expect(store.confirm(travel)).toBe(true);
    return dest.entry.path;
  }

  beforeEach(() => {
    store = createHistoryStore();
  });

  describe("文書内検索", () => {
    const a = tab("a");
    function preview(top: number, moved = true) {
      const away = top !== store.search?.origin.position.top;
      store.previewSearch(moved, { top, away, closedTop: top, closedAway: away });
    }
    function travel(direction: Direction) {
      const candidate = store.peek(direction, [a]);
      expect(candidate).toBeDefined();
      expect(store.confirm(store.begin(candidate!, direction, () => true))).toBe(true);
    }

    it("検索前の位置を保持し、検索先を元の進む先の手前に挿入する", () => {
      store.record(a);
      store.jump(a, location(10), location(20));
      store.jump(a, location(20), location(30));
      store.record(tab("d"));
      travel(-1);
      travel(-1);
      const before = store.entries.map((e) => e.id);
      store.startSearch(a, location(22));
      store.update(a, location(50));
      preview(50);
      store.startSearch(a, location(50));
      expect(store.peek(-1, [a])?.location?.position.top).toBe(22);
      expect(store.peek(1, [a])?.location?.position.top).toBe(30);
      expect(store.entries.map((e) => e.id)).toEqual(before);
      store.finishSearch(a, location(70), true);
      store.finishSearch(a, location(70), true);
      expect(store.index).toBe(2);
      expect(store.entries.map((e) => e.positions.rendered?.position.top)).toEqual([
        10,
        22,
        70,
        30,
        undefined,
      ]);
      expect(store.entries.filter((_, i) => i !== 2).map((e) => e.id)).toEqual(before);
      travel(-1);
      expect(store.current.positions.rendered?.position.top).toBe(22);
      travel(1);
      travel(1);
      expect(store.current.positions.rendered?.position.top).toBe(30);
      expect(store.peek(1, [a])?.entry.path).toBe("d");
      store.jump(a, location(31), location(35));
      expect(store.peek(1, [a])).toBeUndefined();
    });

    it("起点が唯一の履歴でも検索後は戻れ、他モードの位置は起点にだけ残る", () => {
      store.record(a);
      store.update({ ...a, viewMode: "source" }, location(7));
      store.startSearch(a, location(12));
      expect(store.peek(-1, [a])).toBeUndefined();
      preview(32);
      expect(store.peek(-1, [a])?.location).toEqual(location(12));
      store.finishSearch(a, location(32), true);
      expect(store.current.positions.source).toBeUndefined();
      travel(-1);
      expect(store.current.positions.source).toEqual(location(7));
      expect(store.peek(1, [a])?.location).toEqual(location(32));
    });

    it.each([
      [49, 0],
      [49, 23],
      [49, 48],
      [50, 0],
      [50, 1],
      [50, 23],
      [50, 49],
    ])("%i件で添字 %i から検索しても直前の起点を必ず残す", (count, i) => {
      store.record(a);
      for (let n = 1; n < count; n++) store.jump(a, location(n - 1), location(n));
      while (store.index > i) travel(-1);
      const ids = store.entries.map((e) => e.id);
      store.startSearch(a, location(i));
      preview(80);
      expect(store.entries).toHaveLength(count);
      expect(store.peek(1, [a])?.entry.id).toBe(ids[i + 1]);
      store.finishSearch(a, location(80), true);
      expect(store.entries).toHaveLength(50);
      expect(store.peek(-1, [a])?.entry.id).toBe(ids[i]);
      expect(store.peek(1, [a])?.entry.id).toBe(ids[i + 1]);
      expect(store.entries.filter((e) => e !== store.current).map((e) => e.id)).toEqual(
        count === 49 ? ids : i === 0 ? ids.slice(0, -1) : ids.slice(1)
      );
    });

    it("満杯の先頭からの検索で、別モードの先にある削除予定の末尾だけを候補から外す", () => {
      const source = { ...a, viewMode: "source" as const };
      store.record(a);
      for (let n = 1; n < 49; n++) store.jump(source, location(n - 1), location(n));
      store.record(tab("other"));
      const first = store.entries[0];
      store.confirm(store.begin({ entry: first, tab: a }, -1, () => true));
      store.startSearch(a, location(0));
      expect(store.peek(1, [a])?.entry.path).toBe("other");
      preview(80);
      expect(store.peek(1, [a])).toBeUndefined();
      preview(0, false);
      store.finishSearch(a, location(0), false);
      expect(store.entries).toHaveLength(50);
      expect(store.peek(1, [a])?.entry.path).toBe("other");
    });

    it("別文書の進む先を順にたどり、検索を重ねても以前の地点と位置を失わない", () => {
      const c = tab("c"),
        d = tab("d");
      for (const [n, t] of [a, c, d].entries()) {
        store.record(t);
        store.update(t, location(10 + n));
      }
      const tail = store.entries.slice(1);
      travel(-1);
      travel(-1);
      for (const top of [40, 80]) {
        store.startSearch(a, location(10));
        preview(top);
        store.finishSearch(a, location(top), true);
        travel(-1);
      }
      expect(store.entries.slice(3)).toEqual(tail);
      expect(store.entries.map((e) => e.positions.rendered?.position.top)).toEqual([
        10, 80, 40, 11, 12,
      ]);
      for (const t of [a, a, c, d]) {
        const next = store.peek(1, [a, c, d])!;
        expect(next.tab).toBe(t);
        store.confirm(store.begin(next, 1, () => true));
      }
    });

    it("再描画中に閉じると最後の同一版だけを使い、古い通知は新たな検索に適用しない", () => {
      store.record(a);
      store.startSearch(a, location(3));
      preview(40);
      store.update(a, location(40));
      store.finishLastSearch(a, 1, true);
      expect(store.peek(-1, [a])?.location).toEqual(location(3));
      expect(store.current.positions.rendered).toEqual(location(40));
      store.startSearch(a, location(40));
      preview(90);
      store.update(a, location(90));
      store.finishSearch({ ...a, id: "old" }, location(30), true);
      store.finishSearch({ ...a, viewMode: "source" }, location(30), true);
      store.finishSearch(a, { ...location(30), revision: 0 }, true);
      expect(store.search?.origin).toEqual(location(40));
      store.finishLastSearch(a, 2, true);
      expect(store.search).toBeUndefined();
      expect(store.entries).toHaveLength(2);
    });

    it.each([true, false])(
      "再描画中の文末では検索欄を閉じる場合だけ表示範囲を広げる（閉鎖 %s）",
      (closed) => {
        store.record(a);
        store.startSearch(a, location(1200));
        store.previewSearch(true, { top: 1400, away: true, closedTop: 1200, closedAway: false });
        expect(store.peek(-1, [a])).toBeUndefined();
        store.finishLastSearch(a, 1, closed);
        expect(store.entries).toHaveLength(closed ? 1 : 2);
        expect(store.current.positions.rendered?.position.top).toBe(closed ? 1200 : 1400);
      }
    );

    it("起点の訪問IDが変わった後や検索できない表示には追加しない", () => {
      store.record(a);
      store.jump(a, location(1), location(2));
      store.startSearch(a, location(2));
      travel(-1);
      store.finishSearch(a, location(99), true);
      expect(store.current.positions.rendered).toEqual(location(1));
      store.startSearch({ ...a, renderMode: "safe" }, location(1));
      store.startSearch({ ...a, sample: true }, location(1));
      expect(store.search).toBeUndefined();
    });

    it("移動なし、起点に戻った検索、当該タブを閉じた後の通知では追加しない", () => {
      store.record(a);
      store.jump(a, location(10), location(40));
      travel(-1);
      store.startSearch(a, location(10));
      store.finishSearch(a, location(12), true);
      expect(store.current.positions.rendered?.position.top).toBe(12);
      store.startSearch(a, location(12));
      preview(40);
      preview(12, false);
      expect(store.peek(-1, [a])).toBeUndefined();
      store.finishSearch(a, location(12), false);
      expect(store.entries).toHaveLength(2);
      store.startSearch(a, location(12));
      preview(75);
      store.forget(a, true);
      store.finishSearch(a, location(75), true);
      expect(store.entries).toHaveLength(1);
      expect(store.current.positions).toEqual({});
    });
  });

  it("描画中の版変更で失効した同一文書の地点を飛ばして確定する", () => {
    const a = tab("a");
    store.record(a);
    store.jump(a, location(10), location(20));
    store.jump(a, location(20), location(30));
    store.begin(store.peek(-1, [a])!, -1, () => true);
    store.validate(a, 2, (p) => (p.top === 20 ? undefined : { revision: 2, position: p }));
    const arrival = store.arrival(a)!;
    expect(arrival.location?.position.top).toBe(10);
    expect(store.confirm(arrival.travel)).toBe(true);
    expect(store.index).toBe(0);
    store.begin(store.peek(1, [a])!, 1, () => true);
    store.validate(a, 3, () => undefined);
    expect(store.arrival(a)).toBeUndefined();
    expect(store.index).toBe(0);
    expect(store.request).toBeUndefined();
  });

  it("同一文書にもう候補がなければ、別文書の再探索に方向を渡す", () => {
    const a = tab("a");
    record("earlier");
    store.record(a);
    store.jump(a, location(1), location(2));
    store.begin(store.peek(-1, [a])!, -1, () => true);
    store.validate(a, 2, () => undefined);
    const directions: Direction[] = [];
    expect(store.arrival(a, (request) => directions.push(request.direction))).toBeUndefined();
    expect(directions).toEqual([-1]);
    expect(store.peek(-1, [a])?.entry.title).toBe("earlier");
    expect(store.index).toBe(2);
  });

  it("別文書の仮表示中に背後の起点だけを閉じても前後の訪問を維持する", () => {
    const a = tab("a"),
      b = tab("b"),
      c = tab("c");
    store.record(a);
    store.update(a, location(10));
    store.record(b);
    store.jump(b, location(20), location(25));
    store.record(c);
    const go = store.begin(store.peek(-1, [a, b, c])!, -1, () => true);
    store.confirm(go);
    const toA = store.begin(store.peek(-1, [a, b, c])!, -1, () => true);
    store.confirm(toA);
    const origin = store.current.id;
    const travel = store.begin(store.peek(-1, [a, b, c])!, -1, () => true);
    store.record(a);
    store.forget(b, false);
    store.record(a);
    expect(paths()).toEqual(["a", "b", "c"]);
    expect(store.request).toBe(travel);
    expect(store.current.positions).toEqual({});
    expect(store.confirm(travel)).toBe(true);
    expect(store.peek(1, [a, c])?.entry.title).toBe("b");
    expect(store.entries[1].id).toBe(origin);
    step(1);
    expect(store.peek(1, [a, c])?.entry.title).toBe("c");
  });

  it("recordで末尾に追加されindexが追従する", () => {
    record("/a.md");
    record("/b.md");
    expect(paths()).toEqual(["/a.md", "/b.md"]);
    expect(store.index).toBe(1);
    expect(!!store.peek(-1, [])).toBe(true);
    expect(!!store.peek(1, [])).toBe(false);
  });

  it("現在位置と同じパスのrecordは無視される（連続重複排除）", () => {
    record("/a.md");
    record("/a.md");
    expect(paths()).toEqual(["/a.md"]);
  });

  it("戻った状態でrecordすると進む側の履歴が破棄される", () => {
    record("/a.md");
    record("/b.md");
    record("/c.md");
    step(-1); // → b
    record("/d.md");
    expect(paths()).toEqual(["/a.md", "/b.md", "/d.md"]);
    expect(store.index).toBe(2);
  });

  it("戻った先と同じパスのrecordは無視され進む履歴も保持される", () => {
    record("/a.md");
    record("/b.md");
    step(-1); // → a
    record("/a.md"); // 戻る/進むによる切替でeffectが発火したケース
    expect(paths()).toEqual(["/a.md", "/b.md"]);
    expect(store.index).toBe(0);
    expect(!!store.peek(1, [])).toBe(true);
  });

  it("stepで戻る/進むができ、端ではnullを返して動かない", () => {
    record("/a.md");
    record("/b.md");
    expect(step(-1)).toBe("/a.md");
    expect(step(-1)).toBeNull();
    expect(store.index).toBe(0);
    expect(step(1)).toBe("/b.md");
    expect(step(1)).toBeNull();
    expect(store.index).toBe(1);
  });

  it("空の履歴でstepしてもnullを返す", () => {
    expect(step(-1)).toBeNull();
    expect(step(1)).toBeNull();
  });

  it("上限50件を超えると古いものから捨てられる", () => {
    for (let i = 0; i < 60; i++) {
      record(`/f${i}.md`);
    }
    expect(store.entries.length).toBe(50);
    expect(paths()[0]).toBe("/f10.md");
    expect(paths()[49]).toBe("/f59.md");
    expect(store.index).toBe(49);
  });

  it("missing(-1)で除去後、同方向のstepが次の古いエントリを指す", () => {
    record("/a.md");
    record("/b.md");
    record("/c.md");
    expect(step(-1, true)).toBe("/b.md");
    expect(paths()).toEqual(["/a.md", "/c.md"]);
    expect(step(-1)).toBe("/a.md");
  });

  it("missing(1)で除去後、同方向のstepが次の新しいエントリを指す", () => {
    record("/a.md");
    record("/b.md");
    record("/c.md");
    step(-1);
    step(-1); // → a
    expect(step(1, true)).toBe("/b.md");
    expect(paths()).toEqual(["/a.md", "/c.md"]);
    expect(step(1)).toBe("/c.md");
  });

  it("missingで先頭エントリを除去するとそれ以上戻れない", () => {
    record("/a.md");
    record("/b.md");
    step(-1, true);
    expect(paths()).toEqual(["/b.md"]);
    expect(step(-1)).toBeNull();
  });

  it("再登録時は同一文書の全訪問のキーだけを置き換える", () => {
    const a = tab("A");
    a.source = {
      id: "z",
      kind: "zip",
      label: "z",
      nativePath: "D:/work/z.zip",
      capabilities: {
        watch: "container",
        fullTextSearch: true,
        wikiLinks: true,
        externalEditor: false,
        respectGitignore: false,
      },
    };
    a.document = { sourceId: "z", path: "index.md" };
    store.record(a);
    record("other");
    store.record(a);
    store.record({
      ...a,
      path: "updated",
      source: { ...a.source, id: "y" },
      document: { ...a.document, sourceId: "y" },
    });
    expect(paths()).toEqual(["updated", "other", "updated"]);
    expect(store.index).toBe(2);
  });

  it("移動中の候補の参照では分岐せず、スクロールで進む履歴を切り捨てない", () => {
    const a = tab("A");
    store.record(a);
    store.jump(a, location(10), location(20));
    store.jump(a, location(25), location(30));
    const previous = store.peek(-1, [a])!;
    expect(previous.location).toEqual(location(25));
    const moving = store.begin(previous, -1, () => true);
    expect(store.index).toBe(2);
    store.confirm(moving);
    store.update(a, location(28));
    expect(store.peek(1, [a])?.location).toEqual(location(30));
    store.stage(location(28));
    expect(store.peek(-1, [a])?.location).toEqual(location(28));
    expect(store.peek(1, [a])).toBeUndefined();
    store.stage();
    expect(store.peek(1, [a])?.location).toEqual(location(30));
    store.jump(a, location(28), location(80));
    expect(store.peek(1, [a])).toBeUndefined();
    expect(store.entries.map((v) => v.positions.rendered?.position.top)).toEqual([10, 28, 80]);
  });

  it("期限切れ・古い要求は確定せず、別文書の枠にいる間は元の位置を書き換えない", () => {
    const a = tab("A"),
      b = tab("B");
    store.record(a);
    store.update(a, location(5));
    store.record(b);
    store.update(b, location(50));
    const before = store.peek(-1, [a, b])!;
    const original = store.begin(before, -1, () => true);
    store.record(a);
    store.update(a, location(20));
    store.fail(original);
    expect(store.current.positions.rendered).toEqual(location(50));
    expect(store.peek(1, [a, b], a.id)?.location).toEqual(location(50));
    const retry = store.begin(before, -1, () => true);
    expect(store.confirm(original)).toBe(false);
    expect(store.arrival(a)?.location).toEqual(location(5));
    expect(store.confirm(retry)).toBe(true);
    expect(store.peek(1, [a, b])?.location).toEqual(location(50));
    const obsolete = store.begin(store.peek(1, [a, b])!, 1, () => false);
    expect(store.confirm(obsolete)).toBe(false);
    store.missing(obsolete);
    expect(paths()).toEqual(["A", "B"]);
  });

  it("別文書の仮表示から読み続けるときは表示中の文書の区間だけを複製する", () => {
    const a = tab("A"),
      b = tab("B");
    store.record(a);
    store.jump(a, location(5), location(55));
    store.record(b);
    store.update(b, location(80));
    const travel = store.begin(store.peek(-1, [a, b])!, -1, () => true);
    store.record(a);
    store.fail(travel);
    store.interrupt(a);
    store.update(a, location(35));
    expect(store.section(a)?.visits.map((e) => e.path)).toEqual(["A", "A"]);
    expect(store.peek(1, [a, b])?.location).toEqual(location(80));
  });

  it("X A₁ [A₂] A₃ Y A₄ の区間と添字だけを独立に引き継ぐ", () => {
    const a = tab("A"),
      copy = { ...a, id: "copy" };
    record("X");
    store.record(a);
    store.jump(a, location(1), location(2));
    store.jump(a, location(2), location(3));
    record("Y");
    store.record(a);
    store.update(a, location(4));
    const move = (d: Direction) => store.confirm(store.begin(store.peek(d, [a])!, d, () => true));
    move(-1);
    move(-1);
    move(-1);
    const right = createHistoryStore();
    right.seed(store.section(a)!, copy.id);
    right.record(copy);
    expect(right.entries).toHaveLength(3);
    expect(right.index).toBe(1);
    expect(right.peek(-1, [copy])?.location).toEqual(location(1));
    expect(right.peek(1, [copy])?.location).toEqual(location(3));
    right.jump(copy, location(17), location(42));
    expect(store.current.positions.rendered).toEqual(location(2));
    expect(store.peek(1, [a])?.location).toEqual(location(3));
    expect(store.entries).toHaveLength(6);
    const id = store.current.id;
    store.forget(a);
    expect(paths()).toEqual(["X", "A", "Y", "A"]);
    expect(store.current.id).toBe(id);
    expect(store.current.positions).toEqual({});
    store.record(tab("B"));
    expect(paths()).toEqual(["X", "A", "B"]);
    expect(right.peek(-1, [copy])?.location).toEqual(location(17));
  });

  it("全地点が別モードの区間は境界の訪問に移り、モード別に更新する", () => {
    const a = tab("A"),
      src: Tab = { ...a, viewMode: "source" };
    store.record(a);
    store.jump(a, location(1), location(2));
    record("B");
    store.record(src);
    store.update(src, location(3));
    record("X");
    step(-1);
    step(-1);
    const dest = store.peek(-1, [src])!;
    expect(dest.entry.id).toBe(store.entries[1].id);
    expect(dest.location).toBeUndefined();
    store.confirm(store.begin(dest, -1, () => true));
    expect(store.peek(-1, [src])).toBeUndefined();
    store.update(src, location(9));
    expect(store.current.positions).toEqual({ rendered: location(2), source: location(9) });
    expect(store.peek(-1, [a])?.location).toEqual(location(1));
    expect(store.peek(-1, [{ ...a, renderMode: "safe" }])).toBeUndefined();
  });

  it("内蔵サンプルと未表示状態は履歴を増やさず、複製・更新もしない", () => {
    const sample = { ...tab("sample"), sample: true };
    store.record(sample);
    store.jump(sample, location(0), location(1));
    expect(store.index).toBe(-1);
    const a = tab("A");
    store.record(a);
    store.update(a, location(10));
    store.forget(a);
    store.record(undefined);
    store.record(sample);
    store.update(sample, location(2));
    expect(store.section(sample)).toBeUndefined();
    expect(paths()).toEqual(["A"]);
    expect(store.current.positions).toEqual({});
  });
});

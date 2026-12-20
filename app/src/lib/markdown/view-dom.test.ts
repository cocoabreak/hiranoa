import { describe, expect, it, vi } from "vitest";
import { namespaceViewDom, logicalElementId } from "./view-dom";
import { buildToc, scrollToAnchor } from "./toc-dom";
import { prepareCustomCss } from "$lib/custom-css/scope";

describe("independent document DOM", () => {
  it("表ごとに複数の headers と th の対応を保ち、別表・入れ子・外部を参照しない", () => {
    const root = document.createElement("main");
    root.innerHTML = `<p id="out">別要素</p>
      <table><tr><th id="photo">写真</th><th id="only">番号</th></tr></table>
      <table><tr><th id="early">朝</th><th id="photo" headers="early">写真</th>
        <td headers="early  photo only foreign out missing">A
          <table><tr><th id="foreign">別</th><td headers="photo">B</td></tr></table>
        </td></tr></table>`;
    const right = root.cloneNode(true) as HTMLElement;
    namespaceViewDom(root, "left");
    namespaceViewDom(right, "copy");
    namespaceViewDom(right, "right");
    namespaceViewDom(right, "right");
    for (const [index, pane] of [root, right].entries()) {
      const headers = pane.querySelectorAll("th");
      const cells = pane.querySelectorAll("td");
      expect(headers[2].id).toBe(index ? "right-early" : "left-early");
      expect(headers[3].id).not.toBe(headers[0].id);
      expect(headers[3].headers).toBe(headers[2].id);
      expect(cells[0].headers).toBe(`${headers[2].id} ${headers[3].id}`);
      expect(cells[1]).not.toHaveAttribute("headers");
    }
  });

  it("見出しの名前と説明を同じ本文の参照に限定し、外部の参照だけなら属性を外す", () => {
    const root = document.createElement("main");
    root.innerHTML =
      '<h2 aria-labelledby="nav-back-detail title" aria-describedby="view-other-detail">朝</h2>' +
      '<p id="title">朝の記録</p><p id="note">詳細</p>' +
      '<h3 aria-labelledby="outside" aria-describedby="note outside title">写真</h3>';
    namespaceViewDom(root, "left");
    namespaceViewDom(root, "left");
    const first = root.querySelector("h2")!,
      second = root.querySelector("h3")!;
    expect(first).toHaveAttribute("aria-labelledby", "left-title");
    expect(first).not.toHaveAttribute("aria-describedby");
    expect(second).not.toHaveAttribute("aria-labelledby");
    expect(second).toHaveAttribute("aria-describedby", "left-note left-title");
  });

  it("見出しの子リンクや aria-owns 経由でも、本文外の案内を読み上げ名に混ぜない", () => {
    const outside = document.createElement("span");
    outside.id = "nav-back-detail";
    outside.textContent = "履歴の説明";
    const root = document.createElement("main");
    root.innerHTML =
      '<h2 aria-owns="nav-back-detail"><a href="#next" aria-labelledby="nav-back-detail" aria-describedby="nav-back-detail">写真</a></h2>' +
      '<p id="next" aria-owns="note nav-back-detail">本文</p><span id="note">注記</span>';
    document.body.append(outside, root);
    try {
      namespaceViewDom(root, "left");
      const heading = root.querySelector("h2");
      expect(heading).toHaveAccessibleName("写真");
      expect(heading).not.toHaveAttribute("aria-owns");
      expect(root.querySelector("a")).not.toHaveAttribute("aria-labelledby");
      expect(root.querySelector("a")).not.toHaveAttribute("aria-describedby");
      expect(root.querySelector("p")).toHaveAttribute("aria-owns", "left-note");
    } finally {
      root.remove();
      outside.remove();
    }
  });

  it("折りたたみの同名グループは同じ本文内だけで共有し、繰り返し処理しても変えない", () => {
    const names = ["left", "right"].map((pane) => {
      const root = document.createElement("main");
      root.innerHTML =
        '<details name="notes"></details><details name="notes"></details><details name=""></details><details></details>';
      namespaceViewDom(root, pane);
      namespaceViewDom(root, pane);
      return [...root.querySelectorAll("details")].map((node) => node.getAttribute("name"));
    });
    expect(names).toEqual([
      ["left-notes", "left-notes", "", null],
      ["right-notes", "right-notes", "", null],
    ]);
  });

  it("多数の小さなSVGで文書全体のIDマップを繰り返し複製しない", () => {
    const root = document.createElement("main");
    const svgCount = 50;
    root.innerHTML = Array.from(
      { length: svgCount },
      (_, index) => `<svg><rect id="n${index}"/><use href="#n${index}"/></svg>`
    ).join("");
    const NativeMap = Map;
    let copiedEntries = 0;
    class CountingMap extends NativeMap {
      constructor(input?: Iterable<readonly [unknown, unknown]> | null) {
        super();
        if (input) for (const [key, value] of input) this.set(key, value);
        if (input instanceof NativeMap) copiedEntries += input.size;
      }
    }
    vi.stubGlobal("Map", CountingMap);
    try {
      namespaceViewDom(root, "view-pane");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(copiedEntries).toBeLessThanOrEqual(svgCount * 4);
    expect(root.querySelector("use")?.getAttribute("href")).toBe("#view-pane-n0");
  });
  it("重複用サフィックスと同じ論理IDがあってもDOM IDを衝突させない", () => {
    const root = document.createElement("main");
    root.innerHTML = '<p id="a">1</p><p id="a">2</p><p id="a--duplicate-1">3</p>';
    namespaceViewDom(root, "view-pane");
    const ids = [...root.querySelectorAll("[id]")].map((element) => element.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[2]).toBe("view-pane-a--duplicate-1");
    namespaceViewDom(root, "view-pane");
    expect([...root.querySelectorAll("[id]")].map((element) => element.id)).toEqual(ids);
  });
  it("見出し・脚注・SVG参照を分離し、元のアンカーから対象ルート内へ移動できる", () => {
    const roots = [document.createElement("main"), document.createElement("main")];
    for (const [index, root] of roots.entries()) {
      root.innerHTML =
        '<h1>Intro</h1><p id="fn1">Footnote</p><a href="#fn1">1</a><svg><defs><linearGradient id="gradient"></linearGradient></defs><rect fill="url(#gradient)"></rect><use href="#gradient"></use></svg>';
      buildToc(root);
      namespaceViewDom(root, `view-pane${index}`);
    }
    const ids = roots.flatMap((root) => [...root.querySelectorAll("[id]")].map((el) => el.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(roots[1].querySelector("rect")?.getAttribute("fill")).toBe("url(#view-pane1-gradient)");
    expect(roots[1].querySelector("use")?.getAttribute("href")).toBe("#view-pane1-gradient");
    expect(roots[1].querySelector("a")?.getAttribute("href")).toBe("#fn1");
    const heading = roots[1].querySelector("h1")!;
    heading.scrollIntoView = vi.fn();
    scrollToAnchor(roots[1], "intro");
    expect(heading.scrollIntoView).toHaveBeenCalledOnce();
    expect(logicalElementId(heading)).toBe("intro");
    namespaceViewDom(roots[1], "view-pane1");
    expect(heading.id).toBe("view-pane1-intro");
  });

  it("CSSのID・id属性・escape・疑似クラスを構文として変換し、宣言値を維持する", async () => {
    const generate = await prepareCustomCss(
      '#intro, :is(#章, [id="intro"]) > a:not(#end), #a\\:b { content: "#intro"; color: red; }'
    );
    const css = generate("pane");
    expect(css).toContain("#view-pane-intro");
    expect(css).toContain('[data-logical-id="intro"]');
    expect(css).toContain("#view-pane-a\\:b");
    expect(css).toContain('content: "#intro"');
    expect(css).toContain('[data-view-scope="pane"]');
    expect(generate("second")).toContain("#view-second-intro");
  });
});

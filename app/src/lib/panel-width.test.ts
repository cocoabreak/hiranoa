import { describe, expect, it } from "vitest";
import { panelLayout } from "./panel-width";

const defaults = {
  contentWidth: 951,
  narrowToc: false,
  split: false,
  sidebarVisible: true,
  tocVisible: true,
  sidebarWidth: 224,
  tocWidth: 208,
};
function layout(changes: Partial<typeof defaults> = {}) {
  return panelLayout({ ...defaults, ...changes });
}
describe("常設パネルの上限", () => {
  it("表示幅 700 では 271 が最後の常設幅、既存の大きい保存値なら一時表示", () => {
    const small = { contentWidth: 651, narrowToc: true };
    expect(layout({ ...small, sidebarWidth: 271 })).toEqual({
      sidebar: { max: 271, compact: false },
      toc: { max: null, compact: true },
    });
    expect(layout({ ...small, sidebarWidth: 272 }).sidebar).toEqual({ max: 271, compact: true });
    expect(layout({ ...small, contentWidth: 639 }).sidebar.max).toBeNull();
    expect(layout({ ...small, contentWidth: 640 }).sidebar.max).toBe(260);
  });
  it("両方常設なら相手の幅を確保し、非表示にしたときだけ使える範囲が増える", () => {
    expect(layout()).toEqual({
      sidebar: { compact: false, max: 403 },
      toc: { compact: false, max: 387 },
    });
    expect(layout({ tocVisible: false }).sidebar.max).toBe(480);
    expect(layout({ sidebarVisible: false }).toc.max).toBe(480);
    expect(layout({ tocWidth: 388 }).sidebar.max).toBe(480);
    expect(layout({ tocWidth: 388 }).toc.compact).toBe(true);
    expect(layout({ sidebarWidth: 451, tocWidth: 160 }).toc).toEqual({ max: 160, compact: false });
    expect(layout({ sidebarWidth: 452, tocWidth: 160 }).toc.max).toBeNull();
  });
  it("分割の余白と実測前、広い画面の最大値", () => {
    expect(layout({ contentWidth: 1282, split: true }).toc).toEqual({ max: 208, compact: false });
    expect(layout({ contentWidth: 1281, split: true }).toc.compact).toBe(true);
    expect(layout({ contentWidth: 0 })).toEqual(layout({ contentWidth: 1800 }));
    expect(layout({ contentWidth: 1800 }).toc.max).toBe(480);
  });
  it("上限まで動かしても常設だった両側が一時表示にならない", () => {
    for (const split of [true, false])
      for (const contentWidth of [640, 651, 950, 951, 1080, 1282, 1470, 1880])
        for (const sidebarWidth of [160, 224, 403, 480])
          for (const tocWidth of [160, 208, 387, 480]) {
            const input = {
              split,
              contentWidth,
              narrowToc: contentWidth < 951,
              sidebarWidth,
              tocWidth,
            };
            const { sidebar, toc } = layout(input);
            if (!sidebar.compact) {
              const changed = layout({ ...input, sidebarWidth: sidebar.max! });
              expect(changed.sidebar.compact).toBe(false);
              if (!toc.compact) expect(changed.toc.compact).toBe(false);
            }
            if (!toc.compact)
              expect(layout({ ...input, tocWidth: toc.max! }).toc.compact).toBe(false);
          }
  });
});

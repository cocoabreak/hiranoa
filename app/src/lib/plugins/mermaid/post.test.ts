import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXTERNAL_IMAGES_BLOCKED_EVENT } from "$lib/markdown/external-images";
import { setupLazyMermaid } from "./post";
import { renderAllPending } from "./bulk";

const { initializeMock, renderMock } = vi.hoisted(() => ({
  initializeMock: vi.fn(),
  renderMock: vi.fn(),
}));

vi.mock("mermaid", () => ({
  default: {
    initialize: initializeMock,
    render: renderMock,
  },
}));
vi.mock("./restricted", async () => ({
  getRestrictedRenderer: async () => (await import("./renderer")).renderMermaid,
}));

describe("Mermaid post renderer", () => {
  beforeEach(() => {
    initializeMock.mockClear();
    renderMock.mockReset();
    document.body.innerHTML = "";
  });

  it("正常な図をSVGとして残し、一時DOMだけを削除する", async () => {
    renderMock.mockImplementation(async (id: string, _code: string, host: HTMLElement) => {
      expect(host).toBeInTheDocument();
      expect(host.inert).toBe(true);
      expect(host.style.opacity).toBe("0");
      const temporary = document.createElement("div");
      temporary.id = `d${id}`;
      host.appendChild(temporary);
      return { svg: `<svg id="${id}" role="graphics-document"><text>Diagram</text></svg>` };
    });

    const container = document.createElement("main");
    const diagram = document.createElement("div");
    diagram.className = "mermaid-pending";
    diagram.dataset.code = encodeURIComponent("flowchart TD\n  A-->B");
    container.appendChild(diagram);
    document.body.appendChild(container);

    await renderAllPending(container, "ja");

    const renderId = renderMock.mock.calls[0][0] as string;
    expect(initializeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: "strict",
        suppressErrorRendering: true,
        layout: "elk",
        theme: "default",
        look: "classic",
        flowchart: { minNodeWidth: 0, wrappingWidth: 200 },
        state: { minNodeWidth: 0, wrappingWidth: 200 },
      })
    );
    expect(initializeMock.mock.calls[0][0].secure).toEqual(
      expect.arrayContaining([
        "secure",
        "securityLevel",
        "themeCSS",
        "themeVariables",
        "fontFamily",
        "dompurifyConfig",
      ])
    );
    expect(document.getElementById(`d${renderId}`)).not.toBeInTheDocument();
    expect(document.getElementById(`${renderId}-render-host`)).not.toBeInTheDocument();
    expect(diagram).toHaveClass("mermaid-rendered");
    expect(diagram.querySelector("svg")).toHaveAttribute("id", renderId);
    expect(diagram.querySelector("svg")).toHaveTextContent("Diagram");
    expect(diagram.querySelector(".lightbox-trigger-button")).toBeInTheDocument();
  });

  it("印刷は開始済みの描画を重複実行せず、SVG が揃うまで待つ", async () => {
    const container = document.createElement("main");
    container.innerHTML = '<div class="mermaid-pending" data-code="graph%20LR%3B%20A--%3EB"></div>';
    let finish!: (value: { svg: string }) => void;
    renderMock.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const first = renderAllPending(container, "ja");
    await vi.waitFor(() => expect(renderMock).toHaveBeenCalledOnce());
    let printed = false;
    const second = renderAllPending(container, "ja").then(() => {
      printed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(printed).toBe(false);
    finish({ svg: "<svg><text>Diagram</text></svg>" });
    await Promise.all([first, second]);
    expect(container.querySelector(".mermaid-rendered > svg")).toHaveTextContent("Diagram");
    expect(renderMock).toHaveBeenCalledOnce();
  });

  it("構文エラー時にMermaidの一時DOMを本文外へ残さない", async () => {
    renderMock.mockImplementation(async (id: string, _code: string, host: HTMLElement) => {
      const temporary = document.createElement("div");
      temporary.id = `d${id}`;
      temporary.innerHTML = '<svg><text class="error-text">Syntax error in text</text></svg>';
      host.appendChild(temporary);
      throw new Error("Parse error");
    });

    const container = document.createElement("main");
    const diagram = document.createElement("div");
    diagram.className = "mermaid-pending";
    diagram.dataset.code = encodeURIComponent("flowchart TD\n  A-->");
    container.appendChild(diagram);
    document.body.appendChild(container);

    await renderAllPending(container, "ja");

    expect(document.body.querySelector(".error-text")).not.toBeInTheDocument();
    expect(diagram).toHaveClass("mermaid-error-container");
    expect(diagram).toHaveTextContent("Mermaid レンダリング失敗");
    expect(diagram.querySelector("pre")).toHaveTextContent("flowchart TD");
  });
  it("履歴のCSS資源指定を一時DOM生成前に拒否する", async () => {
    const container = document.createElement("main");
    const diagram = document.createElement("div");
    diagram.className = "mermaid-pending";
    diagram.dataset.code = encodeURIComponent(
      '%%{init: {"themeCSS":".node {fill:url(https://example.invalid/probe)}"}}%%\nflowchart TD\nA[probe]'
    );
    container.append(diagram);
    await renderAllPending(container, "en", false, undefined, true);
    expect(renderMock).not.toHaveBeenCalled();
    expect(diagram).toHaveClass("mermaid-error-container");
  });

  it("未許可の外部画像付きの図を保留して文書単位の許可を促す", async () => {
    const container = document.createElement("main");
    const diagram = document.createElement("div");
    diagram.className = "mermaid-pending";
    diagram.dataset.code = encodeURIComponent(
      'flowchart TD\n  A@{ img: "https://example.invalid/picture.png" }'
    );
    container.append(diagram);
    const onBlocked = vi.fn();

    await renderAllPending(container, "en", false, onBlocked);

    expect(renderMock).not.toHaveBeenCalled();
    expect(diagram).toHaveClass("mermaid-blocked");
    expect(onBlocked).toHaveBeenCalledWith(1);
  });

  it("印刷で保留した図をプレビューへ通知する", async () => {
    const container = document.createElement("main");
    const diagram = document.createElement("div");
    diagram.className = "mermaid-pending";
    diagram.dataset.code = encodeURIComponent(
      'flowchart LR\nA@{ img: "https://example.invalid/picture.png" }'
    );
    container.append(diagram);
    const blocked = vi.fn();
    container.addEventListener(EXTERNAL_IMAGES_BLOCKED_EVENT, blocked);
    await renderAllPending(container, "en");
    expect(diagram).toHaveClass("mermaid-blocked");
    expect(blocked).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ detail: 1 }));
  });

  it("配置の描画待ちに許可が取り消されたら、次の外部画像付きの図を開始しない", async () => {
    let allowed = true;
    let finish!: (value: { svg: string }) => void;
    renderMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const container = document.createElement("main");
    const code = encodeURIComponent(
      'flowchart LR\nA@{ img: "https://example.invalid/diagram.png" }'
    );
    container.innerHTML = `<div class="mermaid-pending" data-code="${code}"></div>`.repeat(2);
    const drawing = renderAllPending(container, "ja", () => allowed);
    await vi.waitFor(() => expect(renderMock).toHaveBeenCalledOnce());
    allowed = false;
    finish({ svg: "<svg></svg>" });
    await drawing;
    expect(renderMock).toHaveBeenCalledOnce();
    expect(container.lastElementChild).toHaveClass("mermaid-blocked");
  });

  it.each([true, false])("購読解除中の印刷を完了する（再購読 %s）", async (observeAgain) => {
    type ObserverCallback = (entries: { target: Element; isIntersecting: boolean }[]) => void;
    let intersect!: ObserverCallback;
    class Observer {
      constructor(callback: ObserverCallback) {
        intersect = callback;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
    vi.stubGlobal("IntersectionObserver", Observer);
    const container = document.createElement("main");
    container.innerHTML = '<div class="mermaid-pending" data-code="graph%20LR%3B%20A--%3EB"></div>';
    const diagram = container.firstElementChild as HTMLElement;
    document.body.append(container);
    let finish!: (value: { svg: string }) => void;
    renderMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const enter = () => intersect([{ target: diagram, isIntersecting: true }]);
    try {
      const stop = setupLazyMermaid(container, "ja");
      enter();
      await vi.waitFor(() => expect(renderMock).toHaveBeenCalledOnce());
      const printing = renderAllPending(container, "ja");
      stop();
      expect(diagram).toHaveClass("mermaid-pending");
      renderMock.mockResolvedValueOnce({ svg: "<svg><text>New</text></svg>" });
      const stopNext = observeAgain ? setupLazyMermaid(container, "ja") : undefined;
      if (observeAgain) {
        enter();
        await vi.waitFor(() => expect(diagram).toHaveClass("mermaid-processing"));
      }
      finish({ svg: "<svg><text>Old</text></svg>" });
      await printing;
      expect(diagram).toHaveTextContent("New");
      expect(diagram).not.toHaveTextContent("Old");
      stopNext?.();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

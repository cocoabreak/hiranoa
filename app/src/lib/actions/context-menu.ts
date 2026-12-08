import { openOtherPaneLabel } from "$lib/pane-labels";
import { logicalElementId } from "$lib/markdown/view-dom";
import { i18n } from "$lib/i18n/index.svelte";
import type {
  MermaidLayout,
  DocumentRef,
  DocumentSourceInfo,
  RenderMode,
  TocHeading,
  ViewMode,
} from "$lib/types";
import { createReferenceSubmenu } from "$lib/actions/reference-menu";

interface ViewerContextMenuParams {
  event: MouseEvent;
  openOther?: () => void;
  /** 右クリック位置の探索上限となるコンテンツルート要素 */
  contentEl: HTMLElement;
  activeTab: {
    id?: string;
    path: string;
    nativePath?: string | null;
    canOpenExternalEditor: boolean;
    mermaidLayout?: MermaidLayout;
    title: string;
    document?: DocumentRef;
    source?: DocumentSourceInfo;
  };
  /** HTMLエクスポート用の描画済みHTML。描画失敗時は null。 */
  renderedHtml: string | null;
  renderMode: RenderMode;
  viewMode?: ViewMode;
}

export function hasRenderedContextContent(renderMode: RenderMode, viewMode?: ViewMode): boolean {
  return renderMode === "full" && (viewMode ?? "rendered") === "rendered";
}

/** event.target から contentEl までを遡り、SVG要素上で右クリックされたかを判定する */
function findTargetSvg(event: MouseEvent, contentEl: HTMLElement): SVGSVGElement | null {
  let target = event.target as HTMLElement | null;
  while (target && target !== contentEl) {
    if (target.tagName?.toLowerCase() === "svg") {
      return target as unknown as SVGSVGElement;
    }
    target = target.parentElement;
  }
  return null;
}

export function findTargetHeading(
  event: MouseEvent,
  contentEl: HTMLElement,
  enabled = true
): TocHeading | null {
  if (!enabled) return null;
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const heading = target.closest<HTMLElement>("h1,h2,h3,h4,h5,h6");
  if (!heading || !contentEl.contains(heading) || !heading.id) return null;
  return {
    level: Number.parseInt(heading.tagName.slice(1), 10),
    text: heading.textContent?.trim() ?? "",
    id: logicalElementId(heading),
  };
}

/**
 * ビューア上の右クリックメニューを構築して表示する。
 * 通常表示のSVG上ではPNG/SVG保存を追加し、HTML保存も提供する。セーフモードでは
 * 描画済みHTML依存の項目を除外する。重いエクスポート系モジュールは表示時に動的importする。
 */
export async function showViewerContextMenu(params: ViewerContextMenuParams): Promise<void> {
  const { event, contentEl, activeTab, renderedHtml, renderMode, viewMode } = params;
  const m = i18n.m;
  const openLabel = openOtherPaneLabel(
    contentEl.closest<HTMLElement>("[data-pane-id]")?.dataset.paneId
  );
  const targetSvg = findTargetSvg(event, contentEl);
  const hasRenderedContent = hasRenderedContextContent(renderMode, viewMode);

  event.preventDefault();
  try {
    const { Menu, MenuItem, PredefinedMenuItem } = await import("@tauri-apps/api/menu");
    const { openExternalEditor } = await import("$lib/actions/file-actions");
    const { saveAsHtml, saveAsSvg, saveAsPng, printDocument } =
      await import("$lib/actions/export-actions");

    const items: (
      | Awaited<ReturnType<typeof MenuItem.new>>
      | Awaited<ReturnType<typeof PredefinedMenuItem.new>>
      | Awaited<ReturnType<typeof createReferenceSubmenu>>
    )[] = [
      await PredefinedMenuItem.new({ item: "Copy", text: m.contextMenu.copy }),
      await PredefinedMenuItem.new({ item: "SelectAll", text: m.contextMenu.selectAll }),
      await PredefinedMenuItem.new({ item: "Separator" }),
    ];

    if (params.openOther)
      items.push(await MenuItem.new({ text: openLabel, action: params.openOther }));

    if (activeTab.document && activeTab.source) {
      items.push(
        await createReferenceSubmenu({
          document: activeTab.document,
          source: activeTab.source,
          title: activeTab.title,
          heading: findTargetHeading(event, contentEl, hasRenderedContent),
        }),
        await PredefinedMenuItem.new({ item: "Separator" })
      );
    }

    if (hasRenderedContent && targetSvg) {
      items.push(
        await MenuItem.new({
          text: m.contextMenu.saveImagePng,
          action: () => saveAsPng(targetSvg, activeTab.title),
        }),
        await MenuItem.new({
          text: m.contextMenu.saveImageSvg,
          action: () => saveAsSvg(targetSvg, activeTab.title),
        }),
        await PredefinedMenuItem.new({ item: "Separator" })
      );
    }

    if (hasRenderedContent && renderedHtml !== null) {
      items.push(
        await MenuItem.new({
          text: m.contextMenu.saveAsHtml,
          action: () => saveAsHtml(activeTab, renderedHtml),
        })
      );
    }

    items.push(
      await MenuItem.new({
        text: m.contextMenu.print,
        action: () => printDocument(contentEl, activeTab.id),
      }),
      await PredefinedMenuItem.new({ item: "Separator" })
    );
    if (activeTab.canOpenExternalEditor && activeTab.nativePath) {
      items.push(
        await MenuItem.new({
          text: m.contextMenu.openExternalEditor,
          action: () => openExternalEditor(activeTab.nativePath ?? undefined),
        })
      );
    }

    const menu = await Menu.new({ items });
    await menu.popup();
  } catch (err) {
    console.error("コンテキストメニューの表示に失敗しました:", err);
  }
}

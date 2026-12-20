export const MIN_ZOOM = 0.25;
const ZOOM_STEP = 1.2;
const PAN_STEP = 0.1;
const LARGE_PAN_STEP = 0.35;

export const directions = ["left", "up", "down", "right"] as const;
export type Direction = (typeof directions)[number];
export type ViewAction = Direction | "zoomIn" | "zoomOut" | "fit";
type Frame = { width: number; height: number };
// 100% 時の枠の中心からの距離。SVG ビューポート内の余白は含めない。
export type Geometry = Frame & Record<Direction, number>;
export type View = { zoom: number; x: number; y: number };
export const initialView: View = { zoom: 1, x: 0, y: 0 };

export function keyAction(e: KeyboardEvent): ViewAction | null {
  if (e.isComposing || e.altKey || e.metaKey) return null;
  if (e.key === "+" || e.key === "=") return "zoomIn";
  if (!e.shiftKey && e.key === "-") return "zoomOut";
  if (!e.shiftKey && e.key === "0") return "fit";
  if (e.ctrlKey) return null;
  switch (e.key) {
    case "ArrowLeft":
      return "left";
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowRight":
      return "right";
    default:
      return null;
  }
}

export function measureMedia(
  frame: HTMLElement,
  media: SVGSVGElement | HTMLImageElement,
  view: View
): Geometry | null {
  const rect = frame.getBoundingClientRect();
  const box = media.getBoundingClientRect();
  if (!rect.width || !rect.height || !box.width || !box.height) return null;
  let { left, top, right, bottom } = box;
  if (media instanceof SVGSVGElement) {
    const vb = media.viewBox.baseVal;
    const matrix = media.getScreenCTM();
    if (matrix && vb.width && vb.height) {
      // getScreenCTM は preserveAspectRatio、viewBox の原点、拡大・移動を含む。
      const start = new DOMPoint(vb.x, vb.y).matrixTransform(matrix);
      const end = new DOMPoint(vb.x + vb.width, vb.y + vb.height).matrixTransform(matrix);
      left = Math.max(left, start.x);
      top = Math.max(top, start.y);
      right = Math.min(right, end.x);
      bottom = Math.min(bottom, end.y);
    }
  } else {
    if (!media.naturalWidth || !media.naturalHeight) return null;
    const scale = Math.min(box.width / media.naturalWidth, box.height / media.naturalHeight);
    const dx = (box.width - media.naturalWidth * scale) / 2;
    const dy = (box.height - media.naturalHeight * scale) / 2;
    left += dx;
    right -= dx;
    top += dy;
    bottom -= dy;
  }
  const cx = rect.left + rect.width / 2 + view.x;
  const cy = rect.top + rect.height / 2 + view.y;
  return {
    width: rect.width,
    height: rect.height,
    left: (left - cx) / view.zoom,
    right: (right - cx) / view.zoom,
    up: (top - cy) / view.zoom,
    down: (bottom - cy) / view.zoom,
  };
}

export function moveView(
  view: View,
  action: ViewAction,
  bounds: Geometry | null,
  large = false
): View {
  if (action === "fit") return initialView;
  if (action === "zoomIn" || action === "zoomOut") {
    const zoom =
      action === "zoomIn" ? view.zoom * ZOOM_STEP : Math.max(MIN_ZOOM, view.zoom / ZOOM_STEP);
    return Number.isFinite(zoom * 100) && zoom !== view.zoom ? { ...view, zoom } : view;
  }
  if (!bounds) return view;
  const horizontal = action === "left" || action === "right";
  const axis = horizontal ? "x" : "y";
  const size = horizontal ? bounds.width : bounds.height;
  const sign = action === "left" || action === "up" ? -1 : 1;
  const remaining = sign * (bounds[action] * view.zoom + view[axis]) - size / 2;
  // DOM のサブピクセル誤差で端のボタンが有効なままにならないようにする。
  if (remaining < 0.01) return view;
  const step = Math.min(remaining, size * (large ? LARGE_PAN_STEP : PAN_STEP));
  return { ...view, [axis]: view[axis] - sign * step };
}

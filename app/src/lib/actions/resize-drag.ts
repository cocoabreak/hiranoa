export interface ResizeDragOptions {
  edge: "left" | "right" | "top" | "bottom";
  size: number;
  min: number;
  max: number;
  defaultSize: number;
  enabled?: boolean;
  onchange: (size: number) => void;
  oncommit: (size: number) => void;
  ondragchange?: (dragging: boolean) => void;
}

export function resizeDrag(node: HTMLElement, initial: ResizeDragOptions) {
  let options = initial;
  let drag: { id: number; initial: number; size: number; point: number } | undefined;

  function point(event: PointerEvent) {
    switch (options.edge) {
      case "right":
        return event.clientX;
      case "left":
        return -event.clientX;
      case "bottom":
        return event.clientY;
      case "top":
        return -event.clientY;
    }
  }

  function clamp(value: number) {
    return Math.min(options.max, Math.max(options.min, value));
  }

  function onPointerDown(event: PointerEvent) {
    if (
      drag ||
      options.enabled === false ||
      event.button !== 0 ||
      !event.isPrimary ||
      (event.target as HTMLElement).closest("button")
    )
      return;
    node.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, initial: options.size, size: options.size, point: point(event) };
    options.ondragchange?.(true);
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return;
    // CSS px の差を使う。上限を越えた距離を持ち越さず、逆方向にはすぐ戻せる。
    const next = point(event);
    drag.size = clamp(drag.size + next - drag.point);
    drag.point = next;
    options.onchange(Math.round(drag.size));
  }

  function finishDrag(event?: PointerEvent) {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    const { initial, size } = drag;
    drag = undefined;
    options.ondragchange?.(false);
    if (event?.type !== "pointerup") {
      options.onchange(initial);
      return;
    }
    const width = Math.round(clamp(size));
    options.onchange(width);
    if (width !== initial) options.oncommit(width);
  }

  function onDoubleClick(event: MouseEvent) {
    if (options.enabled === false || (event.target as HTMLElement).closest("button")) return;
    const width = clamp(options.defaultSize);
    options.onchange(width);
    options.oncommit(width);
  }

  node.addEventListener("pointerdown", onPointerDown);
  node.addEventListener("pointermove", onPointerMove);
  node.addEventListener("pointerup", finishDrag);
  node.addEventListener("pointercancel", finishDrag);
  node.addEventListener("lostpointercapture", finishDrag);
  node.addEventListener("dblclick", onDoubleClick);

  return {
    update(next: ResizeDragOptions) {
      options = next;
      if (!drag) return;
      // ドラッグ中にウィンドウが狭まったら、次の移動を待たずに表示を合わせる。
      const size = clamp(drag.size);
      if (size === drag.size) return;
      drag.size = size;
      options.onchange(Math.round(size));
    },
    destroy() {
      // 一時表示への切り替えでは、イベントが届かないまま境界だけが外れる。
      finishDrag();
      node.removeEventListener("pointerdown", onPointerDown);
      node.removeEventListener("pointermove", onPointerMove);
      node.removeEventListener("pointerup", finishDrag);
      node.removeEventListener("pointercancel", finishDrag);
      node.removeEventListener("lostpointercapture", finishDrag);
      node.removeEventListener("dblclick", onDoubleClick);
    },
  };
}

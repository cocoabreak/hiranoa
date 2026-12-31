<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { X } from "@lucide/svelte";
  import { focusTrap, hasFocusTrap } from "$lib/actions/focus-trap";
  import { i18n } from "$lib/i18n/index.svelte";
  let {
    titleId,
    title,
    onclose,
    children,
  }: { titleId: string; title: string; onclose: () => void; children: Snippet } = $props();

  async function close() {
    onclose();
    await tick();
    // 狭幅への移行で元の境界がなく、通常のフォーカス復帰先がない場合。
    if (document.activeElement === document.body && !hasFocusTrap())
      document
        .querySelector<HTMLElement>(".titlebar [data-app-menu]")
        ?.focus({ preventScroll: true });
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  role="presentation"
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-3 print:hidden"
  onclick={(event) => {
    if (event.target === event.currentTarget) close();
  }}
>
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
    tabindex="-1"
    use:focusTrap={{ onEscape: close }}
    class="width-dialog max-h-full w-full max-w-sm overflow-y-auto rounded-lg border bg-background text-sm text-foreground shadow-xl"
  >
    <div class="flex items-center justify-between gap-2 py-2 pl-4 pr-2">
      <h2 id={titleId} class="font-semibold">{title}</h2>
      <button type="button" class="icon-button" aria-label={i18n.m.common.close} onclick={close}>
        <X size={17} aria-hidden="true" />
      </button>
    </div>
    {@render children()}
  </div>
</div>

<style>
  .width-dialog :global(.width-actions button) {
    display: inline-flex;
    flex: 1 0 auto;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 0 9px;
    border: 1px solid hsl(var(--border));
    border-radius: 6px;
    font-size: 13px;
  }
  .width-dialog :global(.width-actions button[aria-disabled="true"]) {
    color: hsl(var(--muted-foreground));
    background: hsl(var(--muted));
    cursor: not-allowed;
  }
  .width-dialog :global(.width-actions button:not([aria-disabled="true"]):hover) {
    color: hsl(var(--primary));
    background: hsl(var(--accent));
  }
</style>

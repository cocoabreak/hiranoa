<script lang="ts">
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
  import { restoreSavedTabs, discardSavedTabs } from "$lib/tabs-store";
  import { i18n } from "$lib/i18n/index.svelte";

  let { ready }: { ready: boolean } = $props();
  const m = $derived(i18n.m.sessionRestore);
  // 起動引数で文書を開いた場合、保存抑止用の visible は起動処理中だけ有効になる。
  const visible = $derived(ready && sessionRestorePromptStore.visible);

  let busy = $state(false);
  let spoken = $state("");
  let finished = false;

  // WebView2 が空の通知領域を認識してから、操作前の読者にだけ質問を伝える。
  const ANNOUNCE_DELAY_MS = 800;
  $effect(() => {
    if (finished) return;
    if (ready && (!visible || busy || document.activeElement !== document.body)) return;
    const events = new AbortController();
    const { signal } = events;
    let timer: ReturnType<typeof setTimeout>;
    function cancel(event?: Event) {
      // 起動時に自動で body に届く focusin は読者の操作に含めない。
      if (event?.type === "focusin" && event.target === document.body) return;
      finished = true;
      clearTimeout(timer);
      events.abort();
      spoken = "";
    }
    // 起動処理中のキーやホイール操作でも、後から質問を読み上げない。
    for (const type of ["focusin", "keydown", "pointerdown", "wheel"])
      document.addEventListener(type, cancel, { capture: true, passive: true, signal });
    if (!ready) return () => events.abort();

    // 表示言語が変わったら前の通知を消し、起動案内を繰り返さない。
    const question = m.prompt;
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        // 背面起動でも WebView2 の document.hasFocus() は true になり得る。
        const active = await getCurrentWindow()
          .isFocused()
          .catch(() => false);
        if (active && !signal.aborted && document.hasFocus()) {
          window.removeEventListener("focus", schedule);
          spoken = question;
        }
      }, ANNOUNCE_DELAY_MS);
    }
    window.addEventListener("focus", schedule, { signal });
    schedule();
    return cancel;
  });

  async function handleRestore() {
    busy = true;
    await restoreSavedTabs();
    sessionRestorePromptStore.hide();
  }

  async function handleDiscard() {
    busy = true;
    await discardSavedTabs();
    sessionRestorePromptStore.hide();
  }
</script>

<span class="sr-only" role="status" aria-live="polite" aria-atomic="true" lang={i18n.locale}
  >{spoken}</span
>
{#if visible}
  <div
    class="fixed bottom-4 left-1/2 z-50 flex w-max max-w-[calc(100%-2*var(--rail-width))] -translate-x-1/2 flex-wrap items-center gap-3 rounded-lg border bg-background px-4 py-2 text-sm shadow-lg print:hidden"
  >
    <span aria-hidden={!!spoken}>{m.prompt}</span>
    <div class="flex flex-wrap gap-3" role="group" aria-label={m.group}>
      <button
        onclick={handleRestore}
        disabled={busy}
        class="rounded bg-primary px-2 py-1 text-xs text-primary-foreground hover:opacity-90 disabled:opacity-50"
      >
        {m.restore}
      </button>
      <button
        onclick={handleDiscard}
        disabled={busy}
        class="rounded px-2 py-1 text-xs hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
      >
        {m.discard}
      </button>
    </div>
  </div>
{/if}

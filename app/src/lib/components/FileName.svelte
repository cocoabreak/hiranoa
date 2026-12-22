<script module lang="ts">
  let behavior: Promise<typeof import("./file-name")> | undefined;
</script>

<script lang="ts">
  let { name, path }: { name: string; path?: string } = $props();
  let label: HTMLSpanElement;
  let short = $state<string>();

  $effect(() => {
    const full = name;
    const location = path;
    const lifetime = new AbortController();
    short = undefined;
    // 初期表示と計測非対応の環境では通常の CSS 省略を使う。
    behavior ??= import("./file-name");
    void behavior.then(({ observeName }) => {
      if (!lifetime.signal.aborted)
        observeName(label, full, location, (value) => (short = value), lifetime.signal);
    });
    return () => lifetime.abort();
  });
</script>

<span
  bind:this={label}
  aria-hidden="true"
  class="relative truncate"
  data-full={short ? name : undefined}
>
  <span class:absolute={short} class:inset-0={short}>{short ?? name}</span>
</span>

<style>
  /* 不可視の原文に対するブラウザーの末尾「…」を重ねない。 */
  [data-full] {
    text-overflow: clip;
  }

  /* 表示を短くしても flex の基準幅と行高は元の名前から決める。 */
  [data-full]::before {
    content: attr(data-full);
    visibility: hidden;
  }
</style>

<script lang="ts">
  import { i18n } from "$lib/i18n/index.svelte";
  import {
    nextSplitRatio,
    splitPercentages,
    SPLIT_STEP,
    type SplitPosition,
  } from "$lib/split-position";
  import WidthDialog from "./WidthDialog.svelte";

  let {
    split,
    position,
    onadjust,
    onclose,
  }: {
    split: boolean;
    position: SplitPosition | null;
    onadjust: (step: number) => void;
    onclose: () => void;
  } = $props();
  const m = $derived(i18n.m.split);
  const percent = $derived(position && splitPercentages(position));
</script>

<WidthDialog titleId="split-position-title" title={m.title} {onclose}>
  <div class="border-t p-4">
    <div aria-live="polite" aria-atomic="true">
      {#if percent}
        <div class="font-semibold tabular-nums">
          {m.value(percent.left, percent.right)}
        </div>
      {/if}
      <div id="split-range" class="mt-1 text-xs text-muted-foreground">
        {#if !percent}
          {split ? m.narrow : m.single}
        {:else if percent.min === percent.max}
          {m.fixed}
        {:else}
          {m.range(percent.min, percent.max)}
        {/if}
      </div>
    </div>
    <div class="width-actions mt-3 flex flex-wrap gap-2">
      {#each [{ label: m.widenLeft, step: SPLIT_STEP }, { label: m.equal, step: 0 }, { label: m.widenRight, step: -SPLIT_STEP }] as action}
        {@const disabled = !position || nextSplitRatio(position, action.step) === position.ratio}
        <button
          type="button"
          aria-disabled={disabled}
          aria-describedby="split-range"
          onclick={() => {
            if (!disabled) onadjust(action.step);
          }}>{action.label}</button
        >
      {/each}
    </div>
  </div>
</WidthDialog>

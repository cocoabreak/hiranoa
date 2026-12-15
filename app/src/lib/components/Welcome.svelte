<script lang="ts">
  import {
    BookOpen,
    FilePlus,
    FolderOpen,
    FileArchive,
    ChevronRight,
    Command,
    PanelsTopLeft,
    MousePointer2,
  } from "@lucide/svelte";
  import { runCommand } from "$lib/commands/registry";
  import { openSample } from "$lib/actions/sample";
  import { panels } from "$lib/actions/panels.svelte";
  import { recentStore } from "$lib/stores/recent.svelte";
  import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
  import { i18n } from "$lib/i18n/index.svelte";
  import BrandMark from "./BrandMark.svelte";
  import Landscape from "./Landscape.svelte";
  import RecentItems from "./RecentItems.svelte";

  const m = $derived(i18n.m);
  const hasRecent = $derived(
    recentStore.files.length + recentStore.folders.length + recentStore.archives.length > 0
  );
</script>

{#snippet sample()}
  <button
    class="home-action"
    onclick={openSample}
    disabled={sessionRestorePromptStore.visible || sessionRestorePromptStore.restoring}
  >
    <BookOpen />{m.shell.sample}<ChevronRight size={15} />
  </button>
{/snippet}

<main class="home">
  <div class="home-inner">
    <div class="illustration">
      <Landscape />
      <div class="masthead">
        <BrandMark size={44} shaded />
        <h1>Hiranoa</h1>
        <p>{m.shell.reader}</p>
      </div>
    </div>
    <div class="home-columns">
      <section>
        <h2>{m.shell.open}</h2>
        <button class="home-action" onclick={() => runCommand("file.open")}>
          <FilePlus />{m.common.openFile}<kbd class="key-hint">Ctrl O</kbd>
        </button>
        <button class="home-action" onclick={() => runCommand("file.openFolder")}>
          <FolderOpen />{m.common.openFolder}<kbd class="key-hint">Ctrl Shift O</kbd>
        </button>
        <button class="home-action" onclick={() => runCommand("file.openArchive")}>
          <FileArchive />{m.shell.archive}<ChevronRight size={15} />
        </button>
        {#if hasRecent}{@render sample()}{/if}
      </section>
      <section>
        {#if hasRecent}
          <h2>
            {m.shell.recent}<button
              class="link-button text-primary hover:underline"
              onclick={() => panels.show("recent")}>{m.shell.allRecent}</button
            >
          </h2>
          <RecentItems preview />
        {:else}
          <h2>{m.shell.start}</h2>
          {@render sample()}
          <button class="home-action" onclick={() => runCommand("commandPalette.open")}>
            <Command />{m.picker.commandPaletteTitle}<kbd class="key-hint">Ctrl Shift P</kbd>
          </button>
          <button
            class="home-action"
            onclick={() => runCommand("workspace.layouts")}
            disabled={sessionRestorePromptStore.visible || sessionRestorePromptStore.restoring}
          >
            <PanelsTopLeft />{m.shell.workspace}<ChevronRight size={15} />
          </button>
        {/if}
      </section>
    </div>
    <div class="drop-hint"><MousePointer2 size={15} />{m.shell.drop}</div>
  </div>
</main>

<style>
  .home {
    container-type: inline-size;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: safe center;
    align-items: center;
    overflow: auto;
    padding: clamp(20px, 5vh, 64px) 6%;
  }
  .home-inner {
    width: min(100%, 852px);
    margin: auto;
  }
  .illustration {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    overflow: hidden;
    border-radius: 17px;
    isolation: isolate;
    aspect-ratio: 900/264;
    background: #f6f3e7;
  }
  .illustration:after {
    content: "";
    position: absolute;
    inset: 0;
    border: 1px solid #6857310b;
    border-radius: inherit;
    pointer-events: none;
  }
  :global(.landscape) {
    width: 100%;
    height: 100%;
    position: absolute;
    inset: 0;
    z-index: -1;
  }
  .masthead {
    padding: 12px 0 12px 6.5%;
    color: #153f36;
  }
  .masthead :global(.brand-mark) {
    width: clamp(28px, 5cqw, 45px);
    height: auto;
  }
  .masthead h1 {
    font:
      normal clamp(38px, 7.6cqw, 68px)/1.15 Georgia,
      "Times New Roman",
      serif;
    letter-spacing: -0.045em;
    margin: 4px 0 8px;
  }
  .masthead p {
    color: #4f7064;
    font: 500 clamp(11px, 1.6cqw, 14px)/1.5 var(--ui);
    letter-spacing: 0.08em;
  }
  :global(.dark) .illustration :global(.landscape) {
    filter: brightness(0.82) saturate(0.85);
  }
  .home-columns {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: clamp(32px, 7cqw, 80px);
    margin: clamp(24px, 5.5vh, 48px) 2.8% 30px;
  }
  .home-columns section {
    min-width: 0;
  }
  .home-columns h2 {
    height: 30px;
    display: flex;
    gap: 7px;
    align-items: center;
    font-size: 15px;
    letter-spacing: 0.02em;
    font-weight: 650;
    color: hsl(var(--heading));
    margin: 0 6px 9px;
  }
  .home-columns h2 .link-button {
    margin-left: auto;
    font-size: 11px;
  }
  .home-action {
    width: 100%;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 14px;
    padding: 0 9px;
    font-size: 14px;
    font-weight: 500;
    text-align: left;
  }
  .home-action :global(svg:first-child) {
    width: 19px;
    height: 19px;
    color: hsl(var(--primary));
  }
  .home-action > :global(:last-child) {
    margin-left: auto;
    color: hsl(var(--muted-foreground));
  }
  .home-action + .home-action {
    border-top: 1px solid hsl(var(--hairline));
    border-radius: 0;
  }
  .home-action:hover {
    border-radius: 7px;
    background: hsl(var(--panel));
  }
  .drop-hint {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    min-height: 52px;
    padding: 10px 12px;
    border: 1px dashed color-mix(in srgb, hsl(var(--border)) 70%, hsl(var(--muted-foreground)));
    background: color-mix(in srgb, hsl(var(--panel)) 46%, transparent);
    color: hsl(var(--muted-foreground));
    font-size: 12px;
    border-radius: 10px;
  }

  .home-action:disabled {
    opacity: 0.55;
  }
  .illustration {
    min-height: 150px;
  }
  @container (width < 600px) {
    .home-columns {
      grid-template-columns: 1fr;
      gap: 20px;
      margin: 22px 0;
    }
    .home-action {
      height: 42px;
    }
    .masthead {
      padding-left: 5%;
    }
    .illustration :global(.landscape) {
      min-width: 460px;
    }
    .masthead h1 {
      font-size: clamp(32px, 10cqw, 46px);
    }
    .masthead p {
      letter-spacing: 0.03em;
    }
  }
  @container (width < 280px) {
    .home-action .key-hint {
      display: none;
    }
    .home-action {
      gap: 7px;
    }
  }
</style>

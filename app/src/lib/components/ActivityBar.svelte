<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import {
    Files,
    Search,
    Network,
    History,
    Layers,
    Command,
    Moon,
    Sun,
    Settings,
  } from "@lucide/svelte";
  import { runCommand } from "$lib/commands/registry";
  import { panels } from "$lib/actions/panels.svelte";
  import { settingsStore } from "$lib/stores/settings.svelte";
  import { sessionRestorePromptStore } from "$lib/stores/session-restore-prompt.svelte";
  import { uiStore, type SidebarTab } from "$lib/stores/ui.svelte";
  import { saveSettings } from "$lib/settings-store";
  import { i18n } from "$lib/i18n/index.svelte";

  const m = $derived(i18n.m);
  const systemDark = new MediaQuery("(prefers-color-scheme: dark)");
  const dark = $derived(
    settingsStore.settings.theme === "system"
      ? systemDark.current
      : settingsStore.settings.theme === "dark"
  );
  const themeLabel = $derived(dark ? m.shell.light : m.shell.dark);

  function toggleTheme() {
    settingsStore.setTheme(dark ? "light" : "dark");
    void saveSettings();
  }
</script>

{#snippet panel(tab: SidebarTab, Icon: typeof Files, label: string, shortcut = "")}
  <button
    data-panel={tab}
    title={label + shortcut}
    aria-label={label}
    aria-pressed={panels.visible && uiStore.sidebarActiveTab === tab}
    onclick={() => panels.toggleSidebar(tab)}
  >
    <Icon />
  </button>
{/snippet}

<nav class="rail overflow-y-auto print:hidden" aria-label={m.shell.navigation}>
  {@render panel("explorer", Files, m.sidebar.explorer)}
  {@render panel("search", Search, m.shell.search, " (Ctrl+Shift+F)")}
  {@render panel("links", Network, m.sidebar.links)}
  <span class="rail-line shrink-0"></span>
  {@render panel("recent", History, m.shell.recent)}
  <button
    title={m.shell.workspace}
    aria-label={m.shell.workspace}
    disabled={sessionRestorePromptStore.visible || sessionRestorePromptStore.restoring}
    onclick={() => runCommand("workspace.layouts")}><Layers /></button
  >
  <div class="flex-1"></div>
  <button
    title={m.picker.commandPaletteTitle + " (Ctrl+Shift+P)"}
    aria-label={m.picker.commandPaletteTitle}
    onclick={() => runCommand("commandPalette.open")}><Command /></button
  >
  <button title={themeLabel} aria-label={themeLabel} onclick={toggleTheme}>
    {#if dark}<Sun />{:else}<Moon />{/if}
  </button>
  <button
    title={m.commands.openSettings + " (Ctrl+,)"}
    aria-label={m.commands.openSettings}
    onclick={() => runCommand("settings.open")}><Settings /></button
  >
</nav>

<style>
  .rail {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    width: var(--rail-width);
    padding: 13px 0 10px;
    background: hsl(var(--rail));
    flex-shrink: 0;
    color: #c2d6cb;
  }

  .rail button {
    width: 35px;
    height: 35px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    position: relative;
    border-radius: 9px;
  }
  .rail button :global(svg) {
    width: 19px;
    height: 19px;
    stroke-width: 1.7;
  }
  .rail button:enabled:hover,
  .rail button[aria-pressed="true"] {
    background-color: #ffffff17;
    color: #fff;
  }
  .rail button[aria-pressed="true"]:before {
    content: "";
    height: 18px;
    width: 3px;
    border-radius: 0 3px 3px 0;
    position: absolute;
    left: -7px;
    background: #f9bf72;
  }
  .rail-line {
    width: 20px;
    background: #ffffff24;
    height: 1px;
    margin: 8px 0;
  }
  .rail {
    scrollbar-width: none;
  }
  .rail button:focus-visible {
    outline-color: white;
  }
  .rail button:disabled {
    opacity: 0.43;
  }
  @media (max-height: 470px) {
    .rail {
      gap: 2px;
      padding: 5px 0;
    }
    .rail-line {
      margin: 4px 0;
    }
  }
</style>

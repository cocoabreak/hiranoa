<script lang="ts">
  import PickerDialog from "$lib/components/PickerDialog.svelte";
  import { openSourceMarkdown } from "$lib/actions/file-actions";
  import {
    displayDocumentPath,
    documentKey,
    listSourceMarkdownDocuments,
  } from "$lib/document-sources";
  import { i18n } from "$lib/i18n/index.svelte";
  import type { PickerItem } from "$lib/picker/picker-match";
  import { explorerStore } from "$lib/stores/explorer.svelte";
  import { pickerStore } from "$lib/stores/picker.svelte";
  import { settingsStore } from "$lib/stores/settings.svelte";
  import type { DocumentRef } from "$lib/types";
  import { basename } from "$lib/utils";

  let { guide = false }: { guide?: boolean } = $props();
  const m = $derived(i18n.m);
  let items = $state<PickerItem[]>([]);
  let documents = new Map<string, DocumentRef>();
  let loading = $state(false);
  let loadError = $state<string | null>(null);
  let summary = $state("");
  let spoken = $state("");
  let notice = $state("");
  let isCurrent = () => false;
  let dialog: ReturnType<typeof PickerDialog> | undefined;

  $effect(() => {
    const source = explorerStore.source;
    const generation = source?.generation ?? 0;
    const locale = i18n.locale;
    const showHiddenFiles = settingsStore.settings.showHiddenFiles;
    const respectGitignore = settingsStore.settings.respectGitignore;
    let disposed = false;
    const cancelled = () =>
      disposed ||
      source !== explorerStore.source ||
      generation !== (source?.generation ?? 0) ||
      showHiddenFiles !== settingsStore.settings.showHiddenFiles ||
      respectGitignore !== settingsStore.settings.respectGitignore;
    isCurrent = () => !cancelled();

    dialog?.beforeReload();
    items = [];
    summary = "";
    spoken = "";
    notice = "";
    documents = new Map();
    loadError = null;
    if (!source) {
      loading = false;
      return;
    }

    loading = true;
    void listSourceMarkdownDocuments(source.id, showHiddenFiles, respectGitignore, guide)
      .then(async ({ documents: result, entryLimit, incomplete }) => {
        if (cancelled()) return;
        const messages = m.readingGuide;
        if (entryLimit !== null) notice = messages.scanLimit(entryLimit);
        else if (incomplete) notice = messages.incomplete;
        const listed = new Map<string, DocumentRef>();
        for (const document of result) {
          if (document.sourceId === source.id) listed.set(documentKey(document), document);
        }
        if (!guide || !listed.size) {
          if (guide && notice) loadError = messages.noScannedDocuments;
          documents = listed;
          items = Array.from(listed, ([id, document]) => ({
            id,
            label: basename(document.path),
            detail: document.path,
          }));
          return;
        }

        const { collectGuide, guidePathLabel } = await import("$lib/reading-guide/guide");
        if (cancelled()) return;
        const report = await collectGuide(listed, generation, locale, cancelled);
        if (cancelled()) return;
        if (!report?.examined) {
          loadError = messages.failed;
          return;
        }
        const { suggestions, examined, failed } = report;
        items = suggestions.flatMap(({ id, reason }) => {
          const document = listed.get(id);
          if (!document) return [];
          documents.set(id, document);
          return [
            {
              id,
              label: guidePathLabel(document.path),
              keywords: [document.path],
              detail: messages.reasons[reason],
            },
          ];
        });
        const skipped = failed ? " " + messages.skipped(failed) : "";
        const only = items.length === 1 ? describeCandidate(items[0]) : undefined;
        const announcement = messages.announce(items.length, examined, only);
        if (items.length) {
          summary = messages.summary(items.length, examined) + skipped;
          spoken = announcement + skipped;
        } else {
          loadError = messages.noClues + skipped;
          spoken = announcement + " " + loadError;
        }
      })
      .catch((error) => {
        if (!cancelled()) loadError = m.picker.loadFailed(error);
      })
      .finally(() => {
        if (!disposed) loading = false;
      });

    return () => {
      disposed = true;
    };
  });

  function describeCandidate(item: PickerItem): string {
    return m.readingGuide.candidate(item.label, item.detail ?? "");
  }

  async function openItem(item: PickerItem): Promise<void> {
    const document = documents.get(item.id);
    const source = explorerStore.source;
    if (!isCurrent() || !document || !source || document.sourceId !== source.id) return;

    pickerStore.close();
    try {
      await openSourceMarkdown(document, source);
    } catch (error) {
      alert(m.dialog.openFileFailed(displayDocumentPath(source, document), error));
    }
  }

  const emptyMessage = $derived(
    loadError ?? (explorerStore.source ? m.picker.noDocuments : m.picker.noExplorer)
  );
</script>

<PickerDialog
  bind:this={dialog}
  title={guide ? m.readingGuide.title : m.picker.quickOpenTitle}
  placeholder={guide ? m.readingGuide.filter : m.picker.quickOpenPlaceholder}
  guide={guide
    ? { summary, notice, spoken: spoken || emptyMessage, describeCandidate, lang: i18n.locale }
    : undefined}
  {items}
  {loading}
  loadingMessage={m.picker.loading}
  {emptyMessage}
  noResultsMessage={m.picker.noResults}
  onselect={openItem}
  onclose={() => pickerStore.close()}
/>

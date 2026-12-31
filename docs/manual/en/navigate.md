# Navigate and search

[Contents](index.md) · [日本語](../ja/navigate.md)

## Find a place in the current document

- **Jump to a heading.** Press `Ctrl+J` to show the table of contents on the right. Click a heading or use `Tab` to reach it and press `Enter`.
- **Hear the heading again.** Once focus moves from the table of contents to the heading, press `F6` before scrolling to have your screen reader repeat the name once. In split view, you also hear which pane you’re in. Pressing `F6` during the jump takes you straight to the heading.
- **Find a phrase.** Press `Ctrl+F` and type the words. Press `Enter` for the next match, `Shift+Enter` for the previous one, or `Esc` to close the search.
- **Follow a reference.** Click a local Markdown link or a Wiki link in the text. Press `Alt+Left` to go back and `Alt+Right` to go forward.

In a local file, `Alt+Left` also takes you back after a jump from the table of contents. During a search, press `F6` to read with the search term and highlights still visible.

A frame marks the current match in the document, even when it overlaps a link or annotation. In the results list, look for `▶` before the selected line number.

After visiting several matches, wait for scrolling to stop and press `Esc` to close the search. If you’re in a different place, press `Alt+Left` once to return to where you started the search, then `Alt+Right` to revisit the last place you read. If you’re already back where you started, the search adds no history entry.

### Find a phrase that spans bold text

With the interface set to English, choose **Read a sample** on the home screen. Press `Ctrl+F` and search for “morning light crossed”. The words **morning light** are bold and “crossed” is plain text. They form one match. The example in the quote repeats the phrase, so there are two results. Click either row to jump to that passage.

![Find in page lists two matches for “morning light crossed” and highlights the whole phrase across the end of the bold text.](images/inline-find.png)

Matches can also span links and inline code. They stop at paragraph and table cell boundaries.

## Find a document in a folder or ZIP

When you open a folder or ZIP, **Search commands** in the title bar changes to **Search files**. Click it or press `Ctrl+P` and enter part of the file name. To search the contents, click the magnifying glass on the left or press `Ctrl+Shift+F` for **Full-text search**.

If a file is missing from the tree or search results, check how Hiranoa handles hidden files and `.gitignore`. [Files settings](settings.md#files)

To find documents that link to the page you are reading, open **Links** in the sidebar. Choose **Show local link graph** to see how the documents connect, then click a document node to open it.

## Find the English chapters about Mermaid

1. Press `Ctrl+Shift+O` and open the `docs/manual` folder. Press `Ctrl+Shift+F` to open the search panel and select **Properties**.
2. Choose **Add condition**, enter `tags` as the property, select **Value equals**, and enter `mermaid` as the value. Add a second condition with `lang` as the property, **Value equals**, and `en` as the value.
3. Read the descriptions in the results. Open **View diagrams and images** to enlarge a diagram, **Settings** to change its default layout, or **Print and export** to save it as a PNG. Change `en` to `ja` to see the same three chapters in Japanese.

## Read a wide table

If a table is wider than the reading pane, you can scroll it independently. Press `Tab` to reach **Scroll table right**, then use the right and left arrow keys to see other columns. In a tall table, the column headings stay at the top as you scroll down when there’s room for them.

## Switch and rearrange tabs

- **Read another tab.** Press `Ctrl+Tab` for the next tab or `Ctrl+Shift+Tab` for the previous one. Your screen reader announces the document name and tab position. Press `F6` to focus the document where you left off.
- **Move the current tab.** Press `Ctrl+Shift+PageUp` to move it left or `Ctrl+Shift+PageDown` to move it right. Pinned and unpinned tabs move within their own groups. Press `Ctrl+Shift+P` to open the command palette and choose **Move Tab to Start of Group** or **Move Tab to End of Group** to move it in one step.

## Tell tabs with the same name apart

Use `Tab` or `Shift+Tab` to focus a tab name and check its location. When tabs in the same pane share a name, your screen reader reads the part of the folder path that distinguishes them first. For example, if both files are named `README.md` and both are in folders named `docs`, you hear `A/docs` or `B/docs`. Keep listening to hear the full folder path.

## Read two documents side by side

1. Open the document you want to keep on the left.
2. In Explorer, right-click the second document and choose **Split right and open**.
3. Click in the pane you want to read, or press `Ctrl+Alt+Left` or `Ctrl+Alt+Right` to switch to the other pane. If Narrator or another tool uses these keys, press `Ctrl+Shift+P` and choose **Switch active pane**.
4. Press `Ctrl+F` to search the document in the selected pane.

To keep this pair for later, choose **Workspaces** on the left, enter a name, and choose **Save current layout**. To restore it, select the saved layout and choose **Apply**. This replaces the current tabs and pane arrangement.

### Resize panels and panes

Open the **View** menu or press `Ctrl+Shift+P` to open the command palette.

- Choose **Adjust Panel Widths…** to change the saved width of the sidebar or the outline and notes panel. This leaves the width of temporary overlays unchanged. If the window is too narrow to fit a panel beside the document at any width, you can only reset its saved width.
- Choose **Adjust Split Position…** to widen either pane. Choose **Equal widths** to give each pane half the space.

Press `Esc` to close the adjustment dialog, then `F6` to resume reading. You can also press `Tab` to focus a divider and use the left and right arrow keys to move it directly.

## Compare an earlier version of the same document

Open a Markdown file in a local Git repository and choose **History** beside the tabs. Select a commit under **Old version**, then another commit or **Working file** under **New version**. Use **Visual diff** to compare the rendered pages or **Source diff** to see the Markdown changes line by line.

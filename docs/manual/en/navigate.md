# Navigate and search

[Contents](index.md) · [日本語](../ja/navigate.md)

## Find a place in the current document

- **Jump to a heading.** Press `Ctrl+J` to show the table of contents on the right, then click a heading.
- **Find a phrase.** Press `Ctrl+F`, type the words, and use the previous and next match buttons to step through the results.
- **Follow a reference.** Click a local Markdown link or a Wiki link in the text. Press `Alt+Left` to go back and `Alt+Right` to go forward.

## Find a document in a folder or ZIP

If you remember the file name, press `Ctrl+P` for Quick Open and type part of the name. If you remember words from the document, open the folder or ZIP that contains it, press `Ctrl+Shift+F`, and select a search result.

If a file is missing from the tree or search results, check how Hiranoa handles hidden files and `.gitignore`. [Files settings](settings.md#files)

To find documents that link to the page you are reading, open **Links** in the sidebar. Choose **Show local link graph** to see how the documents connect, then click a document node to open it.

## Find the English chapters about Mermaid

1. Press `Ctrl+Shift+O` and open the `docs/manual` folder. Press `Ctrl+Shift+F` to open the search panel and select **Properties**.
2. Choose **Add condition**, enter `tags` as the property, select **Value equals**, and enter `mermaid` as the value. Add a second condition with `lang` as the property, **Value equals**, and `en` as the value.
3. Read the descriptions in the results. Open **View diagrams and images** to enlarge a diagram, **Settings** to change its default layout, or **Print and export** to save it as a PNG. Change `en` to `ja` to see the same three chapters in Japanese.

## Read two documents side by side

1. Open the document you want to keep on the left.
2. In Explorer, right-click the second document and choose **Split right and open**.
3. Click in the pane you want to read. Pressing `Ctrl+F` now searches the document in that pane.

To keep this pair for later, press `Ctrl+Shift+P`, find **Manage workspace layouts**, enter a name, and choose **Save current layout**. To restore it, select the saved layout and choose **Apply**. This replaces the current tabs and pane arrangement.

## Compare an earlier version of the same document

Open a Markdown file in a local Git repository and choose **History** beside the tabs. Select a commit under **Old version**, then another commit or **Working file** under **New version**. Use **Visual diff** to compare the rendered pages or **Source diff** to see the Markdown changes line by line.

---
description: Change the interface language, fonts, external image permissions, and default layout for Mermaid diagrams.
lang: en
tags: [mermaid, settings]
---

# Settings

[Contents](index.md) · [日本語](../ja/settings.md)

Click the gear in the lower left, press `Ctrl+,`, or choose **File → Settings**. Changes take effect and are saved as you make them. When editing the properties shown above the document, choose **Save** in that section to apply your edits.

## View

| Setting | What it does |
| --- | --- |
| Properties shown above the document | Show selected YAML properties above the text. Choose **Add property**, enter the property and its display name, and optionally give its values readable labels. For example, enter `review_status` as the property, `Review status` as the display name, and `done=Reviewed` as a value label. Enter one mapping per line. Add, remove, or reorder up to 12 properties, then choose **Save**. |
| Language and App theme | For the interface, choose English, Japanese, or **System**. For the app theme, choose **Light**, **Dark**, or **System**. |
| Reading preferences | Choose from three levels each for **Line spacing**, **Letter spacing**, and **Maximum text width**. If lines feel too long, choose a narrower width. **Reset reading preferences** restores only these three settings. |
| Code theme and Show line numbers (code) | For more contrast in code blocks, choose **GitHub Dark High Contrast** or **GitHub Light High Contrast**. Turn on line numbers when you need to point someone to a particular line. |
| Show sidebar and Show outline panel | Toggle the left sidebar and the right outline separately. While reading, use `Ctrl+B` for the sidebar or `Ctrl+J` for the outline. |
| Use local fonts | Select separate font files for **Body** and **Code**. You can replace or remove either one. The fonts apply to Markdown content. |
| Custom CSS | Choose **Browse...** to apply a CSS file to Markdown content and renderer output. Choose **Reload** after editing the file, turn the checkbox off to pause styling, or choose **Clear** to remove the file selection. |

## Files

| Setting | What it does |
| --- | --- |
| Show hidden files and Respect .gitignore | Show hidden files in Explorer. With **Respect .gitignore** enabled, ignored entries are excluded from the tree and search results. |
| Add "Open with Hiranoa" to the context menu | Add the command to Windows Explorer while keeping your default Markdown app. On Windows 11 the command may appear under **Show more options**. |
| External editor executable | Choose **Browse...** to select the editor used by **Open in External Editor** for local files. Choose **Clear** to return to the OS default app. |

## Privacy

| Setting | What it does |
| --- | --- |
| Check for updates at startup | Connect to GitHub Releases when Hiranoa starts to check for a newer version. |
| External images | Choose **Block**, **Ask before loading**, or **Always allow** for external HTTPS images. With the default, **Ask before loading**, you can allow images for just the current document from the message above the text. This also covers external images inside Mermaid diagrams. |

## Renderers

Under **Renderer plugins**, turn each feature on or off for the Markdown you read.

| Setting | What it enables |
| --- | --- |
| KaTeX | Typeset inline math marked with `$...$` and display math marked with `$$...$$`. |
| Markdown dialects | Render footnotes, definition lists, and callouts such as GitHub Alerts. |
| Mermaid | Display a `mermaid` code block as a diagram. |
| Wiki Links | Follow local links written as `[[Page name]]`. |

Use **Default Mermaid layout** to choose ELK (the initial setting) or Dagre. To compare the layouts in one document, use the selector in that tab’s status bar. [View diagrams and images](diagrams.md)

![The Renderers category in Settings. Default Mermaid layout appears below the four plugin checkboxes.](images/renderer-settings.png)

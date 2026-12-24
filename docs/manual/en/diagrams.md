---
description: Enlarge a Mermaid diagram, compare its Dagre and ELK layouts, and display a blocked external image.
lang: en
tags: [mermaid, images]
---

# View diagrams and images

[Contents](index.md) · [日本語](../ja/diagrams.md)

## Open and enlarge a Mermaid diagram

In rendered view, a code block marked `mermaid` appears as a diagram. Open this page in Hiranoa to try the controls on this example.

```mermaid
flowchart LR
    A[Submit claim] --> B[Finance review]
    B --> C[Payment]
```

Hover over the diagram and click the expand icon. Use the mouse wheel to zoom and drag to pan. Press `Esc` to return to the document. You can enlarge images in the same way.

To use the keyboard, press `Tab` to reach the expand button and `Enter` to open it. Use `+` and `-` to zoom and the arrow keys to pan. Hold `Shift` while pressing an arrow key to move farther. Press `0` to fit the whole diagram or image in the window and `Esc` to close it.

## Change the layout from the status bar

Look in the bottom-right corner of the window. Immediately to the right of **Rendered**, the **Auto ▾** selector beside **Mermaid** controls the layout for this tab.

![Right end of the status bar, with the Mermaid layout selector set to Auto beside Rendered.](images/status-bar.png)

1. Click **Auto** and select **Dagre** or **ELK**. Try both on the example above to compare connector paths and spacing.
2. Choose **Auto** to follow the layout specified in each diagram. A flowchart without a layout setting uses the app default, initially ELK. To change your usual layout, open [Renderer settings](settings.md#renderers).

Click **Rendered** to see the diagram source and **Source** to return to the diagram. If the layout selector is missing, open a document in full rendered view and check that **Mermaid** is enabled in Settings.

## Show a blocked external image

If Hiranoa reports that it blocked an external HTTPS image, choose **Load images for this document** if you trust the source. You can change the default behavior in [Privacy settings](settings.md#privacy).

To save a diagram on its own, see [Print and export](export.md).

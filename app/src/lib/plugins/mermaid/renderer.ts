import { DOCUMENT_FORBIDDEN_ATTRIBUTES } from "$lib/markdown/sanitize";

import type { MermaidLayoutPolicy } from "$lib/types";

// Mermaid's configuration is shared within a WebView realm. Set it and finish the
// render as one operation so concurrently visible panes keep their own policy.
let previousRender = Promise.resolve();
let configured: MermaidLayoutPolicy | undefined;
// Mermaid 11 sized short labels to their text and wrapped long labels at 200 px.
const classicLabelSize = { minNodeWidth: 0, wrappingWidth: 200 };

function configure(mermaid: typeof import("mermaid").default, policy: MermaidLayoutPolicy): void {
  if (configured?.layout === policy.layout && configured.forced === policy.forced) return;
  mermaid.initialize({
    startOnLoad: false,
    layout: policy.layout,
    theme: "default",
    look: "classic",
    flowchart: { ...classicLabelSize },
    state: { ...classicLabelSize },
    securityLevel: "strict",
    secure: [
      "secure",
      "securityLevel",
      "startOnLoad",
      "maxTextSize",
      "maxEdges",
      "suppressErrorRendering",
      "themeCSS",
      "themeVariables",
      "fontFamily",
      "dompurifyConfig",
      ...(policy.forced ? ["layout"] : []),
    ],
    dompurifyConfig: {
      FORBID_TAGS: ["style"],
      FORBID_ATTR: DOCUMENT_FORBIDDEN_ATTRIBUTES,
    },
    suppressErrorRendering: true,
  });
  configured = policy;
}

export function renderMermaid(
  id: string,
  code: string,
  policy: MermaidLayoutPolicy = { layout: "elk", forced: false },
  isCurrent: () => boolean = () => true
): Promise<{ svg: string; defaultTheme: boolean }> {
  const result = previousRender.then(async () => {
    const { default: mermaid } = await import("mermaid");
    if (!isCurrent()) throw new Error("Mermaid render cancelled");
    // Nicknamed flowcharts select ELK in the detector, but 12.4.1's renderer
    // consults the site layout. Preserve the keyword when the tab is on Auto.
    if (!policy.forced && policy.layout === "dagre" && code.includes("flowchart-elk")) {
      if (!configured) configure(mermaid, policy); // registers Mermaid's diagram detectors
      if (mermaid.detectType(code) === "flowchart-elk") policy = { layout: "elk", forced: false };
    }
    configure(mermaid, policy);
    // Keep Mermaid's temporary measurement DOM invisible even when it runs in the app document.
    const host = document.createElement("div");
    host.id = `${id}-render-host`;
    host.inert = true;
    host.style.cssText = "position:fixed;inset:0;opacity:0;contain:paint";
    document.body.append(host);
    try {
      const { svg } = await mermaid.render(id, code, host);
      // Read the effective per-diagram theme before the next render resets the shared config.
      return { svg, defaultTheme: mermaid.mermaidAPI.getConfig().theme === "default" };
    } finally {
      host.remove();
    }
  });
  previousRender = result.then(
    () => {},
    () => {}
  );
  return result;
}

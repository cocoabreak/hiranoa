# Frontend structure
- `app/src/routes/+page.svelte`: app lifecycle and top-level event wiring.
- `app/src/lib/actions`: reusable user-operation flows (file, dialog, explorer, history, security).
- `app/src/lib/stores`: Svelte reactive state.
- `app/src/lib/components`: UI components.
- `app/src/lib/markdown`: parsing, rendering, sanitization, search, reading stats.
- `app/src/lib/plugins`: renderer/Markdown extensions.
- `app/src/lib/commands`: command registry, built-ins, keyboard mapping.
- Prefer shared actions over duplicating operation flows in components.
- For file-open authorization, follow [ADR-009](../../../docs/decisions/ADR-009-20260708-ファイルアクセスの信頼境界をRust側に置く.md).

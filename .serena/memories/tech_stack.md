# Tech stack
- Desktop: Tauri v2; Rust edition 2021; WebView2 primary runtime.
- Frontend: Svelte 5 + SvelteKit static adapter, TypeScript strict, Vite, Tailwind CSS 4.
- Tests: Vitest + Testing Library; Rust built-in tests.
- Rich Markdown: markdown-it, Shiki, Mermaid, KaTeX, DOMPurify.
- Package manager: npm in `app/`.
- Rust dependency constraints are in [Cargo.toml](../../app/src-tauri/Cargo.toml) and resolved versions are in [Cargo.lock](../../app/src-tauri/Cargo.lock).

# Backend structure and security
- `app/src-tauri/src/lib.rs`: Tauri setup and command registration.
- `app/src-tauri/src/commands`: filesystem, watcher, search, launch, menu, wiki commands.
- [ADR-009](../../../docs/decisions/ADR-009-20260708-ファイルアクセスの信頼境界をRust側に置く.md) defines the Rust-side filesystem trust boundary, including authorization and persistence.

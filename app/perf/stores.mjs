import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { assertPerformanceWorkspaceIdentity } from "./run-workspace.mjs";

export const markerSettings = { language: "en", theme: "dark" };
const RECENT_MARKER_TITLE = "performance-store-marker";
const STORE_PROBE_NAME = "store-isolation-probe.md";
const SAVE_TIMEOUT_MS = 5000;
const STORE_NAMES = ["settings.json", "tabs.json", "recent.json", "trusted-root.json"];

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function isolationFailure() {
  return Object.assign(failure("PROFILE_ISOLATION_FAILED"), {
    performanceTrialContinuationSafe: false,
  });
}

function snapshotNormalStores(directory) {
  try {
    return STORE_NAMES.map((name) => {
      const file = path.win32.join(directory, name);
      let stat;
      try {
        stat = lstatSync(file, { bigint: true });
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      if (!stat.isFile()) throw isolationFailure();
      return {
        sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
        size: stat.size,
        mtimeNs: stat.mtimeNs,
      };
    });
  } catch {
    // An inaccessible store cannot be assumed absent. Never expose profile paths in diagnostics.
    throw isolationFailure();
  }
}

export function createNormalStoreGuard(directory) {
  const before = snapshotNormalStores(directory);
  return () => {
    if (!isDeepStrictEqual(snapshotNormalStores(directory), before)) throw isolationFailure();
  };
}

function exactU64(value) {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9][0-9]{0,19})$/.test(value) ||
    BigInt(value) > 0xffffffffffffffffn
  ) {
    throw failure("TRUSTED_ROOT_IDENTITY_UNAVAILABLE");
  }
  // Rust expects JSON integers. Converting FILETIME or the volume serial to Number loses bits.
  return JSON.rawJSON(value);
}

export function trustedRootRecord(directory, identity) {
  const id = identity?.fileId;
  if (
    identity?.path !== path.win32.toNamespacedPath(directory) ||
    !Array.isArray(id) ||
    id.length !== 16 ||
    !id.every((byte) => Number.isInteger(byte) && byte >= 0 && byte < 256) ||
    !id.some(Boolean) ||
    identity.creationTime === "0"
  ) {
    throw failure("TRUSTED_ROOT_IDENTITY_UNAVAILABLE");
  }
  return {
    version: 1,
    path: identity.path,
    identity: {
      kind: "windows",
      volume: exactU64(identity.volume),
      file_id: id,
      creation_time: exactU64(identity.creationTime),
    },
  };
}

export function emptySession() {
  return {
    schemaVersion: 2,
    workspace: { panes: [{ tabs: [], activeIndex: null }], activePaneIndex: 0, splitRatio: 0.5 },
    explorer: null,
    expandedDirs: [],
  };
}

export function seedPerformanceStores(workspace, identity) {
  assertPerformanceWorkspaceIdentity(workspace);
  const directory = workspace.performanceAppDataDir;
  const stores = {
    "tabs.json": emptySession(),
    "recent.json": {
      files: [],
      folders: [{ path: directory, title: RECENT_MARKER_TITLE }],
      archives: [],
    },
    "trusted-root.json": { root: trustedRootRecord(directory, identity) },
  };
  for (const [name, value] of Object.entries(stores)) {
    writeFileSync(path.win32.join(directory, name), JSON.stringify(value), { flag: "wx" });
  }
  const probePath = path.win32.join(directory, STORE_PROBE_NAME);
  writeFileSync(probePath, "# performance store isolation probe\n", { flag: "wx" });
  return probePath;
}

export function assertFixtureSession(session, runDir, files) {
  if (session?.schemaVersion !== 2) throw failure("SESSION_SCHEMA_UNSUPPORTED");
  const panes = session.workspace?.panes;
  const tabs = panes?.[0]?.tabs;
  if (
    !Array.isArray(panes) ||
    panes.length !== 1 ||
    !Array.isArray(tabs) ||
    tabs.length !== files.length ||
    !tabs.every(
      (tab) =>
        tab?.source?.kind === "native" &&
        typeof tab.source.nativePath === "string" &&
        path.win32.normalize(tab.source.nativePath) === path.win32.normalize(runDir)
    ) ||
    !files.every((file) => tabs.some((tab) => tab.documentPath === file.fileName))
  ) {
    throw failure("SESSION_TABS_MISMATCH");
  }
}

function readSavedSession(workspace) {
  const file = path.win32.join(workspace.performanceAppDataDir, "tabs.json");
  let stat;
  try {
    assertPerformanceWorkspaceIdentity(workspace);
    stat = lstatSync(file, { throwIfNoEntry: false });
  } catch {
    throw isolationFailure();
  }
  if (!stat) throw failure("SESSION_SAVE_NOT_CONFIRMED");
  if (!stat.isFile()) throw isolationFailure();
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // A save may still be writing. Never include local data in the failure reason.
    throw failure("SESSION_SAVE_NOT_CONFIRMED");
  }
}

export async function assertPerformanceStoresLoaded(
  driver,
  workspace,
  probePath,
  files,
  timeoutMs = SAVE_TIMEOUT_MS
) {
  const markers = await driver
    .evaluate(
      `Promise.all([
    window.__TAURI_INTERNALS__.invoke("load_app_state", { kind: "settings" }),
    window.__TAURI_INTERNALS__.invoke("load_app_state", { kind: "recent" })
  ])`
    )
    .catch(() => null);
  if (!Array.isArray(markers)) throw isolationFailure();
  const [settings, recent] = markers;
  if (
    settings?.settings?.language !== markerSettings.language ||
    settings?.settings?.theme !== markerSettings.theme ||
    !Array.isArray(recent?.folders) ||
    !recent.folders.some((entry) => entry?.title === RECENT_MARKER_TITLE)
  ) {
    throw isolationFailure();
  }
  const probe = await driver.evaluate(
    `window.__TAURI_INTERNALS__.invoke("stat_path", { path: ${JSON.stringify(probePath)} })`
  );
  if (probe?.is_file !== true) throw failure("TRUSTED_ROOT_NOT_RESTORED");

  // load_app_state can reflect in-memory changes even if the store failed to save.
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const session = await driver.evaluate(
      `window.__TAURI_INTERNALS__.invoke("load_app_state", { kind: "tabs" })`
    );
    try {
      assertFixtureSession(session, workspace.runDir, files);
      assertFixtureSession(readSavedSession(workspace), workspace.runDir, files);
      return;
    } catch (error) {
      const pending = ["SESSION_TABS_MISMATCH", "SESSION_SAVE_NOT_CONFIRMED"].includes(error.code);
      if (!pending || Date.now() >= deadline) throw error;
    }
    await delay(50);
  }
}

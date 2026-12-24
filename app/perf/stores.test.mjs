import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  assertFixtureSession,
  assertPerformanceStoresLoaded,
  emptySession,
  markerSettings,
  trustedRootRecord,
} from "./stores.mjs";

const contract = JSON.parse(
  readFileSync(new URL("./fixtures/store-contract.json", import.meta.url), "utf8")
);
const directory = "D:/qa/profile";
const identity = {
  path: contract.trustedRoot.path,
  volume: "3456789",
  fileId: Array.from({ length: 16 }, (_, i) => i + 1),
  creationTime: "12345678",
};
const runDir = "D:\\qa\\run";
const files = [{ fileName: "first.md" }, { fileName: "repeat.md" }];

test("matches the Windows approval record and the actual workspace session contract", () => {
  assert.deepEqual(
    JSON.parse(JSON.stringify(trustedRootRecord(directory, identity))),
    contract.trustedRoot
  );
  assert.deepEqual(emptySession(), contract.initial);
  assertFixtureSession(contract.saved, runDir, files);
});

test("round-trips 64-bit file time and serial numbers as exact JSON integers", () => {
  const root = trustedRootRecord(directory, {
    ...identity,
    volume: "18446744073709551615",
    creationTime: "134175839921234567",
  });
  const encoded = JSON.stringify(root);
  assert.match(encoded, /"volume":18446744073709551615,/);
  assert.match(encoded, /"creation_time":134175839921234567}/);
});

test("rejects a different final path and incomplete or invalid directory identities", () => {
  for (const delta of [
    { path: "D:/qa/profile" },
    { path: "\\\\?\\D:\\qa\\other" },
    { fileId: [] },
    { fileId: Array(16).fill(0) },
    { fileId: Array(16).fill(256) },
    { creationTime: "0" },
    { creationTime: "1.5" },
    { volume: "18446744073709551616" },
    { volume: 123 },
  ]) {
    assert.throws(() => trustedRootRecord(directory, { ...identity, ...delta }), {
      code: "TRUSTED_ROOT_IDENTITY_UNAVAILABLE",
    });
  }
});

test("rejects legacy or unknown schemas, wrong panes, missing, repeated and unrelated documents", () => {
  for (const session of [null, { tabs: [] }, { ...contract.saved, schemaVersion: 3 }]) {
    assert.throws(() => assertFixtureSession(session, runDir, files), {
      code: "SESSION_SCHEMA_UNSUPPORTED",
    });
  }
  for (const change of [
    (panes) => panes.pop(),
    (panes) => panes.push({ tabs: [] }),
    (panes) => panes[0].tabs.pop(),
    (panes) => panes[0].tabs.push(panes[0].tabs[1]),
    (panes) => (panes[0].tabs[1] = panes[0].tabs[0]),
    (panes) => (panes[0].tabs[1].documentPath = "extra.md"),
    (panes) => (panes[0].tabs[0].source.kind = "zip"),
    (panes) => (panes[0].tabs[0].source.nativePath = "D:/qa/elsewhere"),
    (panes) => delete panes[0].tabs[0].source,
  ]) {
    const session = structuredClone(contract.saved);
    change(session.workspace.panes);
    assert.throws(() => assertFixtureSession(session, runDir, files), {
      code: "SESSION_TABS_MISMATCH",
    });
  }
});

test("checks isolation before trust, then rejects unsupported session versions", async () => {
  const settings = { settings: markerSettings };
  const recent = { folders: [{ title: "performance-store-marker" }] };
  const check = (...states) =>
    assertPerformanceStoresLoaded(
      { evaluate: async () => states.shift() },
      { runDir },
      "probe.md",
      files
    );
  const ok = { is_file: true };
  await assert.rejects(check([settings, recent], null), { code: "TRUSTED_ROOT_NOT_RESTORED" });
  await assert.rejects(check([settings, recent], ok, { tabs: [] }), {
    code: "SESSION_SCHEMA_UNSUPPORTED",
  });
  for (const markers of [null, [{}, recent], [settings, {}], [{}, {}]]) {
    await assert.rejects(check(markers, null), {
      code: "PROFILE_ISOLATION_FAILED",
      performanceTrialContinuationSafe: false,
    });
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  assertNoForeignHiranoaProcesses,
  calculateStartupTimings,
  createHiranoaBackgroundGuard,
  finishPerformanceLaunch,
  isProductionTauriUrl,
  measurePerformanceMemoryScenario,
  measurePerformanceWorkspaceStartup,
} from "./measure.mjs";

test("calculates ordered startup phases and rejects missing or reversed milestones", () => {
  const milestones = {
    startupRequestedAt: 10,
    processReadyAt: 11.25,
    cdpListenerReadyAt: 20,
    cdpTargetReadyAt: 20.5,
    documentReadyAt: 24,
    startupReadyAt: 25.125,
  };
  assert.deepEqual(calculateStartupTimings(milestones), {
    startupMs: 15.125,
    startupProcessMs: 1.25,
    startupCdpListenerMs: 8.75,
    startupCdpTargetMs: 0.5,
    startupDocumentMs: 3.5,
    startupInteractiveMs: 1.125,
  });
  assert.throws(
    () => calculateStartupTimings({ ...milestones, cdpTargetReadyAt: 19 }),
    /out of order/
  );
  const missing = { ...milestones };
  delete missing.documentReadyAt;
  assert.throws(() => calculateStartupTimings(missing), /documentReadyAt must be finite/);
});

test("rejects a normal app race without exposing any process termination operation", () => {
  const owned = {
    pid: 4242,
    parentPid: 100,
    creationTime: "2026-08-01T01:02:03.0000000Z",
    executablePath: "c:\\build\\perf\\hiranoa.exe",
  };
  assert.doesNotThrow(() => assertNoForeignHiranoaProcesses(owned, [{ ...owned }]));
  assert.throws(
    () =>
      assertNoForeignHiranoaProcesses(owned, [
        owned,
        {
          ...owned,
          pid: 5151,
          creationTime: "2026-08-01T01:02:04.0000000Z",
          executablePath: "c:\\program files\\hiranoa\\hiranoa.exe",
        },
      ]),
    /started after performance preflight/
  );
});

test("rejects a late normal app race at a completion boundary", () => {
  const owned = {
    pid: 4242,
    parentPid: 100,
    creationTime: "2026-08-01T01:02:03.0000000Z",
    executablePath: "c:\\build\\perf\\hiranoa.exe",
  };
  let checks = 0;
  const guard = createHiranoaBackgroundGuard(owned, () => {
    checks += 1;
    return checks < 3 ? [owned] : [owned, { ...owned, pid: 5151 }];
  });
  assert.doesNotThrow(guard);
  assert.doesNotThrow(guard);
  assert.throws(guard, /started after performance preflight/);
  assert.equal(checks, 3);
});

test("the workspace lease outlives the Job and blocks removal if its release is unsafe", async () => {
  const order = [];
  const errors = await finishPerformanceLaunch(
    [],
    { close: async () => order.push("job") },
    {},
    true,
    () => order.push("cleanup"),
    {
      release: async () => {
        order.push("lease");
        throw new Error("release failed");
      },
    }
  );
  assert.deepEqual(order, ["job", "lease"]);
  assert.equal(errors[0].message, "release failed");
});

test("accepts only exact production Tauri origins", () => {
  for (const value of [
    "https://tauri.localhost/",
    "http://tauri.localhost/index.html",
    "tauri://localhost/",
  ]) {
    assert.equal(isProductionTauriUrl(value), true, value);
  }
  for (const value of [
    "https://tauri.localhost.example/",
    "tauri://localhost-other/",
    "https://tauri.localhost:4444/",
    "https://tauri.localhost/other",
    "https://tauri.localhost/?redirect=example.com",
    "https://example.com/tauri.localhost",
    "not-a-url",
  ]) {
    assert.equal(isProductionTauriUrl(value), false, value);
  }
});

test("collects lease, Job, and workspace cleanup failures", async () => {
  const firstReleaseError = new Error("first release failed");
  const repeatReleaseError = new Error("repeat release failed");
  const jobError = new Error("job failed");
  const workspaceError = new Error("workspace failed");
  const errors = await finishPerformanceLaunch(
    [
      { release: async () => Promise.reject(firstReleaseError) },
      { release: async () => Promise.reject(repeatReleaseError) },
    ],
    {
      terminationConfirmed: true,
      close: async () => Promise.reject(jobError),
    },
    {},
    true,
    () => {
      throw workspaceError;
    }
  );
  assert.deepEqual(errors, [repeatReleaseError, firstReleaseError, jobError, workspaceError]);
});

test("keeps workspace when fixture helper termination is unconfirmed", async () => {
  const unsafe = new Error("fixture helper is still running");
  const jobError = new Error("Job host reported a shutdown error");
  unsafe.performanceWorkspaceCleanupSafe = false;
  let cleaned = false;
  const errors = await finishPerformanceLaunch(
    [{ release: async () => Promise.reject(unsafe) }],
    { terminationConfirmed: true, close: async () => Promise.reject(jobError) },
    {},
    true,
    () => {
      cleaned = true;
    }
  );
  assert.deepEqual(errors, [unsafe, jobError]);
  assert.equal(cleaned, false);
});

test("measures and closes one ready launch without cleaning its reusable workspace", async () => {
  const workspace = { id: "warm-workspace" };
  const job = { id: "warm-job" };
  let finished = false;
  const result = await measurePerformanceWorkspaceStartup(workspace, {
    launchReady: async (actualWorkspace) => {
      assert.equal(actualWorkspace, workspace);
      return {
        job,
        startupTimings: {
          startupMs: 15.125,
          startupProcessMs: 1.25,
          startupCdpListenerMs: 8.75,
          startupCdpTargetMs: 0.5,
          startupDocumentMs: 3.5,
          startupInteractiveMs: 1.125,
        },
      };
    },
    finish: async (leases, actualJob, actualWorkspace, cleanupSafe) => {
      assert.deepEqual(leases, []);
      assert.equal(actualJob, job);
      assert.equal(actualWorkspace, undefined);
      assert.equal(cleanupSafe, true);
      finished = true;
      return [];
    },
  });
  assert.equal(finished, true);
  assert.deepEqual(result, {
    startupMs: 15.125,
    startupProcessMs: 1.25,
    startupCdpListenerMs: 8.75,
    startupCdpTargetMs: 0.5,
    startupDocumentMs: 3.5,
    startupInteractiveMs: 1.125,
  });
});

test("marks an unconfirmed reusable Job shutdown unsafe for workspace cleanup", async () => {
  const job = {
    terminationConfirmed: false,
    close: async () => {
      throw new Error("injected Job shutdown failure");
    },
  };
  await assert.rejects(
    measurePerformanceWorkspaceStartup(
      {},
      {
        launchReady: async () => ({ job, startupTimings: { startupMs: 10 } }),
      }
    ),
    (error) =>
      error.performanceWorkspaceCleanupSafe === false &&
      error.performanceTrialContinuationSafe === false
  );
});

test("keeps reusable workspace cleanup safe after a confirmed trial shutdown failure", async () => {
  const error = new Error("confirmed shutdown failure");
  error.performanceTrialContinuationSafe = false;
  let receivedCleanupSafe;
  await assert.rejects(
    measurePerformanceWorkspaceStartup(
      {},
      {
        launchReady: async () => {
          throw error;
        },
        finish: async (leases, job, workspace, cleanupSafe) => {
          receivedCleanupSafe = cleanupSafe;
          return [];
        },
      }
    ),
    (actual) =>
      actual === error &&
      actual.performanceTrialContinuationSafe === false &&
      actual.performanceWorkspaceCleanupSafe !== false
  );
  assert.equal(receivedCleanupSafe, true);
});

test("measures fixture memory after opening it through the owned CLI path", async () => {
  const workspace = {
    runDir: "C:\\temp\\memory-owned",
    profileDir: "C:\\temp\\memory-owned\\profile",
  };
  const appIdentity = {
    pid: 100,
    creationTime: "2026-08-01T00:00:00.000Z",
    executablePath: "c:\\build\\hiranoa.exe",
  };
  const listenerProcess = {
    pid: 200,
    creationTime: "2026-08-01T00:00:01.000Z",
    executablePath: "c:\\webview2\\msedgewebview2.exe",
  };
  const events = [];
  const lease = { release: async () => {} };
  const job = {
    openFixture: async (fixture) => {
      events.push(["open", fixture.id]);
      return lease;
    },
  };
  const result = await measurePerformanceMemoryScenario(
    { scenario: "plain" },
    {
      allocatePort: async () => 41_237,
      prepareLaunch: () => ({ prepared: true }),
      createWorkspace: () => workspace,
      materializeFixture: (actualWorkspace, fixture) => {
        assert.equal(actualWorkspace, workspace);
        return { ...fixture, fileName: "plain.md", path: "C:\\temp\\memory-owned\\plain.md" };
      },
      launchReady: async () => ({
        job,
        productionDriver: {},
        initialTabId: null,
        appIdentity,
        listenerProcess,
        assertBackgroundCondition: () => events.push(["guard"]),
      }),
      waitForTab: async (driver, previousTabId, fileName) => {
        assert.equal(previousTabId, null);
        assert.equal(fileName, "plain.md");
        events.push(["tab"]);
      },
      waitForFixture: async (driver, fixture) => events.push(["render", fixture.id]),
      collectMemory: async (options) => {
        assert.equal(options.scenario, "plain");
        assert.equal(options.rootIdentity, appIdentity);
        assert.deepEqual(options.requiredIdentities, [listenerProcess]);
        assert.equal(options.ownedProfileDir, workspace.profileDir);
        events.push(["memory"]);
        return { scenario: "plain", status: "not-measured", reason: "injected" };
      },
      finish: async (leases, actualJob, actualWorkspace, cleanupSafe) => {
        assert.deepEqual(leases, [lease]);
        assert.equal(actualJob, job);
        assert.equal(actualWorkspace, workspace);
        assert.equal(cleanupSafe, true);
        events.push(["finish"]);
        return [];
      },
    }
  );
  assert.deepEqual(result, {
    scenario: "plain",
    status: "not-measured",
    reason: "injected",
  });
  assert.deepEqual(events, [
    ["guard"],
    ["open", "plain-v1"],
    ["tab"],
    ["render", "plain-v1"],
    ["guard"],
    ["memory"],
    ["guard"],
    ["finish"],
  ]);
});

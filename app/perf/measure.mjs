import assert from "node:assert/strict";
import { closeSync, openSync, readdirSync, renameSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { WebView2Driver, findFreePort } from "../scripts/webview2-driver.mjs";
import {
  newActiveTabExpression,
  startPlainRenderObservation,
  takePlainRenderObservation,
  startFixtureReplacementObservation,
  waitForFixtureReplacement,
  waitForPerformanceFixture,
} from "./fixture-render.mjs";
import { materializePerformanceFixture, validatePerformanceFixtures } from "./fixtures.mjs";
import { collectStableProcessTreeMemory } from "./memory.mjs";
import { preparePerformanceLaunch } from "./runner.mjs";
import { cleanupPerformanceWorkspace, createPerformanceWorkspace } from "./run-workspace.mjs";
import { acquirePerformanceWorkspaceLease, launchPerformanceJob } from "./windows-job.mjs";
import {
  assertPerformanceStoresLoaded,
  createNormalStoreGuard,
  markerSettings,
  seedPerformanceStores,
} from "./stores.mjs";
import {
  assertOwnedCdpProcess,
  listProcessIdentities,
  queryLoopbackListenerOwner,
  queryProcessDetails,
  queryProcessIdentity,
} from "./windows-process.mjs";

export function isProductionTauriUrl(value) {
  try {
    const url = new URL(value);
    const mainDocument =
      (url.pathname === "/" || url.pathname === "/index.html") &&
      url.search === "" &&
      url.hash === "";
    return (
      mainDocument &&
      (((url.protocol === "http:" || url.protocol === "https:") &&
        url.hostname === "tauri.localhost" &&
        url.port === "") ||
        (url.protocol === "tauri:" && url.hostname === "localhost" && url.port === ""))
    );
  } catch {
    return false;
  }
}

export function assertNoForeignHiranoaProcesses(appIdentity, identities) {
  assert.ok(appIdentity, "performance app identity is missing");
  assert.ok(Array.isArray(identities), "Hiranoa background process query is invalid");
  const foreign = identities.filter(
    (identity) =>
      identity.pid !== appIdentity.pid ||
      identity.creationTime !== appIdentity.creationTime ||
      identity.executablePath !== appIdentity.executablePath
  );
  assert.equal(foreign.length, 0, "another Hiranoa process started after performance preflight");
}

export function createHiranoaBackgroundGuard(appIdentity, listProcesses = listProcessIdentities) {
  return () => assertNoForeignHiranoaProcesses(appIdentity, listProcesses("hiranoa.exe"));
}

function isSharingViolation(error) {
  return ["EBUSY", "EACCES", "EPERM"].includes(error.code);
}

function assertFixtureLeaseProtection(file, runDirectory) {
  let descriptor;
  try {
    descriptor = openSync(file, "r+");
  } catch (error) {
    if (!isSharingViolation(error)) throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  if (descriptor !== undefined) {
    throw new Error("performance fixture lease allowed a concurrent writer");
  }

  const moved = `${runDirectory}.lease-test`;
  try {
    renameSync(runDirectory, moved);
  } catch (error) {
    if (isSharingViolation(error)) return;
    throw error;
  }
  renameSync(moved, runDirectory);
  throw new Error("performance fixture lease allowed its run directory to be renamed");
}

function elapsedMs(start, end) {
  const value = end - start;
  assert.ok(Number.isFinite(value) && value >= 0, "performance duration is invalid");
  return Number(value.toFixed(3));
}

export function calculateStartupTimings(milestones) {
  const ordered = [
    ["startupRequestedAt", milestones?.startupRequestedAt],
    ["processReadyAt", milestones?.processReadyAt],
    ["cdpListenerReadyAt", milestones?.cdpListenerReadyAt],
    ["cdpTargetReadyAt", milestones?.cdpTargetReadyAt],
    ["documentReadyAt", milestones?.documentReadyAt],
    ["startupReadyAt", milestones?.startupReadyAt],
  ];
  for (const [label, value] of ordered) {
    assert.ok(Number.isFinite(value), `${label} must be finite`);
  }
  for (let index = 1; index < ordered.length; index += 1) {
    assert.ok(ordered[index][1] >= ordered[index - 1][1], "startup milestones are out of order");
  }
  return {
    startupMs: elapsedMs(ordered[0][1], ordered[5][1]),
    startupProcessMs: elapsedMs(ordered[0][1], ordered[1][1]),
    startupCdpListenerMs: elapsedMs(ordered[1][1], ordered[2][1]),
    startupCdpTargetMs: elapsedMs(ordered[2][1], ordered[3][1]),
    startupDocumentMs: elapsedMs(ordered[3][1], ordered[4][1]),
    startupInteractiveMs: elapsedMs(ordered[4][1], ordered[5][1]),
  };
}

// The three processes share the Windows wall clock. Reject clock jumps rather
// than reporting the difference as app work. Allow for rounding at both endpoints.
const WALL_CLOCK_TOLERANCE_MS = 5;

function plainTimingError(code) {
  return Object.assign(new Error(code), { code });
}

export function calculatePlainRenderTimings(
  { requestedAt, dispatchAt, tabAt, domAt, confirmedAt },
  totalMs
) {
  const times = [requestedAt, dispatchAt, tabAt, domAt, confirmedAt];
  if (!times.every((t) => Number.isSafeInteger(t) && t > 0)) {
    throw plainTimingError("PLAIN_RENDER_INVALID_MILESTONE");
  }
  if (times.some((t, i) => i > 0 && t < times[i - 1])) {
    throw plainTimingError("PLAIN_RENDER_OUT_OF_ORDER");
  }
  if (
    !Number.isFinite(totalMs) ||
    totalMs < 0 ||
    Math.abs(confirmedAt - requestedAt - totalMs) > WALL_CLOCK_TOLERANCE_MS
  ) {
    throw plainTimingError("PLAIN_RENDER_CLOCK_MISMATCH");
  }
  return {
    requestToDispatchMs: dispatchAt - requestedAt,
    dispatchToTabMs: tabAt - dispatchAt,
    tabToDomMs: domAt - tabAt,
    domToConfirmMs: confirmedAt - domAt,
  };
}

async function waitForNewActiveTab(driver, previousTabId, expectedTitle) {
  await driver.waitFor(newActiveTabExpression(previousTabId, expectedTitle), { timeoutMs: 30_000 });
  await driver.evaluate(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))"
  );
  return driver.evaluate(
    'document.querySelector("[data-tab-id].bg-background")?.dataset.tabId ?? null'
  );
}

export async function finishPerformanceLaunch(
  fixtureLeases,
  job,
  workspace,
  cleanupSafe,
  cleanupWorkspace = cleanupPerformanceWorkspace,
  workspaceLease
) {
  const errors = [];
  for (const fixtureLease of [...fixtureLeases].reverse()) {
    try {
      await fixtureLease.release();
    } catch (error) {
      if (error?.performanceWorkspaceCleanupSafe === false) cleanupSafe = false;
      errors.push(error);
    }
  }
  if (job) {
    try {
      await job.close();
    } catch (error) {
      cleanupSafe = cleanupSafe && job.terminationConfirmed;
      if (!cleanupSafe) error.performanceWorkspaceCleanupSafe = false;
      errors.push(error);
    }
  }
  if (workspaceLease) {
    try {
      await workspaceLease.release();
    } catch (error) {
      cleanupSafe = false;
      errors.push(error);
    }
  }
  if (workspace && cleanupSafe) {
    try {
      cleanupWorkspace(workspace);
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

function throwPerformanceErrors(operationError, cleanupErrors, cleanupSafe) {
  const errors = operationError ? [operationError, ...cleanupErrors] : cleanupErrors;
  if (errors.length === 0) return;
  const error =
    errors.length === 1 ? errors[0] : new AggregateError(errors, "performance launch failed");
  if (errors.length > 1) {
    error.code =
      errors.find((cause) => cause?.code === "PROFILE_ISOLATION_FAILED")?.code ??
      operationError?.code;
  }
  const workspaceCleanupSafe =
    cleanupSafe &&
    !errors.some((candidate) => candidate?.performanceWorkspaceCleanupSafe === false);
  if (!workspaceCleanupSafe || cleanupErrors.length > 0) {
    error.performanceTrialContinuationSafe = false;
  }
  if (!workspaceCleanupSafe) error.performanceWorkspaceCleanupSafe = false;
  throw error;
}

export async function launchReadyPerformanceApp(workspace) {
  let job;
  let cleanupSafe = true;
  try {
    const startupRequestedAt = performance.now();
    job = await launchPerformanceJob(workspace);
    const appIdentity = queryProcessIdentity(job.pid);
    assert.ok(appIdentity, "performance app process disappeared before identity capture");
    assert.equal(
      appIdentity.executablePath,
      path.win32.normalize(workspace.command).toLowerCase(),
      "Job-owned PID does not match the performance executable"
    );
    const assertBackgroundCondition = createHiranoaBackgroundGuard(appIdentity);
    assertBackgroundCondition();
    const processReadyAt = performance.now();

    const driver = new WebView2Driver({ port: workspace.port });
    await driver.waitForCdp(90_000);
    const listenerPid = queryLoopbackListenerOwner(workspace.port);
    assert.equal(job.contains(listenerPid), true, "CDP listener is outside the performance Job");
    const listenerProcess = queryProcessDetails(listenerPid);
    assertOwnedCdpProcess({
      appIdentity,
      listenerProcess,
      profileDir: workspace.profileDir,
      port: workspace.port,
    });
    const cdpListenerReadyAt = performance.now();

    const targets = (await driver.targets()).filter((candidate) =>
      isProductionTauriUrl(candidate.url ?? "")
    );
    assert.equal(targets.length, 1, "performance CDP target is ambiguous");
    const productionDriver = new WebView2Driver({ port: workspace.port, devUrl: targets[0].url });
    const cdpTargetReadyAt = performance.now();
    await productionDriver.waitFor('document.readyState === "complete" && document.body !== null', {
      timeoutMs: 30_000,
    });
    const page = await productionDriver.evaluate(`({
      readyState: document.readyState,
      productionHookAbsent: window.__e2e === undefined,
      bodyChildren: document.body.children.length,
      origin: location.origin
    })`);
    assert.equal(page.readyState, "complete");
    assert.equal(page.productionHookAbsent, true);
    assert.ok(page.bodyChildren > 0);
    assert.equal(isProductionTauriUrl(page.origin), true);
    const documentReadyAt = performance.now();
    await productionDriver.key("Ctrl+Shift+P");
    await productionDriver.waitFor(
      'document.querySelector(\'[role="dialog"] [role="listbox"]\') !== null',
      { timeoutMs: 10_000 }
    );
    const startupReadyAt = performance.now();
    const startupTimings = calculateStartupTimings({
      startupRequestedAt,
      processReadyAt,
      cdpListenerReadyAt,
      cdpTargetReadyAt,
      documentReadyAt,
      startupReadyAt,
    });
    assert.equal(await productionDriver.click(".picker-backdrop"), "OK");
    await productionDriver.waitFor("document.querySelector('[role=\"dialog\"]') === null", {
      timeoutMs: 10_000,
    });
    const initialTabId = await productionDriver.evaluate(
      'document.querySelector("[data-tab-id].bg-background")?.dataset.tabId ?? null'
    );
    assert.equal(initialTabId, null, "performance session did not start empty");
    assertBackgroundCondition();
    return {
      job,
      productionDriver,
      appIdentity,
      listenerProcess,
      assertBackgroundCondition,
      startupTimings,
      startupReadyAt,
      initialTabId,
    };
  } catch (error) {
    if (error?.performanceWorkspaceCleanupSafe === false) {
      cleanupSafe = false;
    }
    const cleanupErrors = await finishPerformanceLaunch([], job, undefined, cleanupSafe);
    throwPerformanceErrors(error, cleanupErrors, cleanupSafe);
  }
}

const MEMORY_FIXTURE_IDS = {
  empty: null,
  plain: "plain-v1",
  rich: "rich-v1",
};

export async function measurePerformanceMemoryScenario(
  { scenario } = {},
  {
    allocatePort = findFreePort,
    prepareLaunch = preparePerformanceLaunch,
    createWorkspace = createPerformanceWorkspace,
    launchReady = launchReadyPerformanceApp,
    collectMemory = collectStableProcessTreeMemory,
    materializeFixture = materializePerformanceFixture,
    waitForTab = waitForNewActiveTab,
    waitForFixture = waitForPerformanceFixture,
    finish = finishPerformanceLaunch,
  } = {}
) {
  if (!Object.hasOwn(MEMORY_FIXTURE_IDS, scenario)) {
    throw new Error("unsupported performance memory scenario");
  }
  const fixtureId = MEMORY_FIXTURE_IDS[scenario];
  const fixture = fixtureId
    ? validatePerformanceFixtures().find((candidate) => candidate.id === fixtureId)
    : null;
  if (fixtureId) assert.ok(fixture, `performance fixture is unavailable: ${fixtureId}`);

  let workspace;
  let job;
  const fixtureLeases = [];
  let cleanupSafe = true;
  let result;
  let operationError;
  try {
    const port = await allocatePort();
    const plan = prepareLaunch({
      port,
      runDir: path.win32.join(os.tmpdir(), "hiranoa-performance-memory-planned"),
    });
    workspace = createWorkspace(plan);
    const materializedFixture = fixture ? materializeFixture(workspace, fixture) : null;
    const launch = await launchReady(workspace);
    job = launch.job;
    if (materializedFixture) {
      launch.assertBackgroundCondition();
      const fixtureLease = await job.openFixture(materializedFixture);
      fixtureLeases.push(fixtureLease);
      await waitForTab(launch.productionDriver, launch.initialTabId, materializedFixture.fileName);
      await waitForFixture(launch.productionDriver, materializedFixture);
    }
    launch.assertBackgroundCondition();
    result = await collectMemory({
      scenario,
      rootIdentity: launch.appIdentity,
      requiredIdentities: [launch.listenerProcess],
      ownedProfileDir: workspace.profileDir,
    });
    launch.assertBackgroundCondition();
  } catch (error) {
    if (error?.performanceWorkspaceCleanupSafe === false) cleanupSafe = false;
    operationError = error;
  }
  const cleanupErrors = await finish(fixtureLeases, job, workspace, cleanupSafe);
  throwPerformanceErrors(operationError, cleanupErrors, cleanupSafe);
  return result;
}

export async function measurePerformanceWorkspaceStartup(
  workspace,
  { launchReady = launchReadyPerformanceApp, finish = finishPerformanceLaunch } = {}
) {
  let job;
  let result;
  let operationError;
  let cleanupSafe = true;
  try {
    const launch = await launchReady(workspace);
    job = launch.job;
    result = structuredClone(launch.startupTimings);
  } catch (error) {
    if (error?.performanceWorkspaceCleanupSafe === false) {
      cleanupSafe = false;
    }
    operationError = error;
  }
  const cleanupErrors = await finish([], job, undefined, cleanupSafe);
  throwPerformanceErrors(operationError, cleanupErrors, cleanupSafe);
  return result;
}

export async function verifyPerformanceLaunch({
  fixtureId = "plain-v1",
  plainPhases = false,
} = {}) {
  if (plainPhases) assert.equal(fixtureId, "plain-v1", "render diagnostics require plain-v1");
  const fixture = validatePerformanceFixtures().find((candidate) => candidate.id === fixtureId);
  assert.ok(fixture, `performance fixture is unavailable: ${fixtureId}`);
  const port = await findFreePort();
  const plan = preparePerformanceLaunch({
    port,
    runDir: path.win32.join(os.tmpdir(), "hiranoa-performance-planned"),
  });
  const assertNormalStoresUnchanged = createNormalStoreGuard(plan.normalAppDataDir);
  let workspaceLease;
  let workspace;
  let job;
  const fixtureLeases = [];
  let cleanupSafe = true;
  let result;
  let operationError;
  try {
    workspace = createPerformanceWorkspace(plan, { settings: markerSettings });
    workspaceLease = await acquirePerformanceWorkspaceLease(workspace, {
      includeStoreIdentity: true,
    });
    const storeProbePath = seedPerformanceStores(workspace, workspaceLease.identity);
    const firstFixture = materializePerformanceFixture(workspace, fixture);
    const repeatFixture = materializePerformanceFixture(workspace, fixture, { variant: "repeat" });
    const launch = await launchReadyPerformanceApp(workspace);
    job = launch.job;
    const {
      productionDriver,
      assertBackgroundCondition,
      startupTimings,
      startupReadyAt,
      initialTabId,
    } = launch;

    assertBackgroundCondition();
    if (plainPhases) await startPlainRenderObservation(productionDriver, firstFixture);
    const requestedAt = plainPhases ? Date.now() : undefined;
    const firstRequestedAt = performance.now();
    const firstFixtureLease = await job.openFixture(firstFixture);
    fixtureLeases.push(firstFixtureLease);
    const firstTabId = await waitForNewActiveTab(
      productionDriver,
      initialTabId,
      firstFixture.fileName
    );
    await waitForPerformanceFixture(productionDriver, firstFixture);
    const firstRenderedAt = performance.now();
    const confirmedAt = plainPhases ? Date.now() : undefined;
    const firstRenderMs = elapsedMs(firstRequestedAt, firstRenderedAt);
    let phases;
    if (plainPhases) {
      const marks = await takePlainRenderObservation(productionDriver);
      phases = calculatePlainRenderTimings(
        {
          requestedAt,
          dispatchAt: firstFixtureLease.dispatchUnixMs,
          tabAt: marks?.tabAt,
          domAt: marks?.domAt,
          confirmedAt,
        },
        firstRenderMs
      );
    }
    assertFixtureLeaseProtection(firstFixture.path, workspace.runDir);

    assertBackgroundCondition();
    await startFixtureReplacementObservation(productionDriver, firstFixture);
    const repeatRequestedAt = performance.now();
    const repeatFixtureLease = await job.openFixture(repeatFixture);
    fixtureLeases.push(repeatFixtureLease);
    const repeatTabId = await waitForNewActiveTab(
      productionDriver,
      firstTabId,
      repeatFixture.fileName
    );
    assert.notEqual(repeatTabId, firstTabId, "repeat fixture reused the first tab");
    await waitForFixtureReplacement(productionDriver);
    await waitForPerformanceFixture(productionDriver, repeatFixture);
    const repeatRenderedAt = performance.now();
    assertBackgroundCondition();
    await assertPerformanceStoresLoaded(productionDriver, workspace, storeProbePath, [
      firstFixture,
      repeatFixture,
    ]);
    assertFixtureLeaseProtection(firstFixture.path, workspace.runDir);
    assertFixtureLeaseProtection(repeatFixture.path, workspace.runDir);
    assert.ok(readdirSync(workspace.profileDir).length > 0, "WebView profile stayed empty");

    result = {
      releaseStarted: true,
      cdpConnected: true,
      cdpOwnershipVerified: true,
      fixtureOpenedThroughCli: true,
      fixtureId: fixture.id,
      fixtureRendered: true,
      repeatFixtureRendered: true,
      fixtureLeaseProtected: true,
      productionHookAbsent: true,
      isolatedProfileCreated: true,
      normalStoresUnchanged: true,
      timings: {
        startupColdMs: startupTimings.startupMs,
        startupProcessMs: startupTimings.startupProcessMs,
        startupCdpListenerMs: startupTimings.startupCdpListenerMs,
        startupCdpTargetMs: startupTimings.startupCdpTargetMs,
        startupDocumentMs: startupTimings.startupDocumentMs,
        startupInteractiveMs: startupTimings.startupInteractiveMs,
        readyToFixtureRequestMs: elapsedMs(startupReadyAt, firstRequestedAt),
        firstRenderMs,
        ...phases,
        repeatRenderMs: elapsedMs(repeatRequestedAt, repeatRenderedAt),
      },
    };
  } catch (error) {
    if (error?.performanceWorkspaceCleanupSafe === false) {
      cleanupSafe = false;
    }
    operationError = error;
  }
  const cleanupErrors = await finishPerformanceLaunch(
    fixtureLeases,
    job,
    workspace,
    cleanupSafe,
    cleanupPerformanceWorkspace,
    workspaceLease
  );
  try {
    assertNormalStoresUnchanged();
  } catch (error) {
    cleanupErrors.push(error);
  }
  throwPerformanceErrors(operationError, cleanupErrors, cleanupSafe);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await verifyPerformanceLaunch({ fixtureId: process.argv[2] ?? "plain-v1" });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

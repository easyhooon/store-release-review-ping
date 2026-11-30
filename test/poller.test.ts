import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Config } from "../src/config.js";
import type { LifecycleState } from "../src/domain/lifecycle.js";
import type { ReleaseObservation } from "../src/google-play.js";
import type { NotificationEvent, Notifier } from "../src/notifier.js";
import { pollOnce } from "../src/poller.js";

test("폴링을 반복해도 상태 전환마다 한 번만 알린다", async () => {
  const directory = await mkdtemp(join(tmpdir(), "play-review-ping-"));
  const config: Config = {
    pollIntervalSeconds: 180,
    stateFile: join(directory, "state.json"),
    apps: [{ packageName: "com.example.app", tracks: ["production"] }],
  };
  let state: LifecycleState = "RELEASE_LIFECYCLE_STATE_IN_REVIEW";
  const events: NotificationEvent[] = [];
  const client = {
    async listReleases(): Promise<ReleaseObservation[]> {
      return [{
        packageName: "com.example.app",
        track: "production",
        releaseName: "2.4.0",
        versionCode: 240,
        state,
      }];
    },
  };
  const notifier: Notifier = {
    async send(event): Promise<void> {
      events.push(event);
    },
  };

  try {
    const resolveNotifiers = () => [notifier];
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      0,
    );
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      0,
    );

    state = "RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED";
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      1,
    );
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      0,
    );

    assert.equal(events.length, 1);
    assert.equal(events[0]?.kind, "approved");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("기준점 이후 internal에 새 버전이 게시되면 한 번 알린다", async () => {
  const directory = await mkdtemp(join(tmpdir(), "play-review-ping-"));
  const config: Config = {
    pollIntervalSeconds: 900,
    stateFile: join(directory, "state.json"),
    apps: [{ packageName: "com.example.app", tracks: ["internal"] }],
  };
  let versionCode = 100;
  const events: NotificationEvent[] = [];
  const client = {
    async listReleases(): Promise<ReleaseObservation[]> {
      return [{
        packageName: "com.example.app",
        track: "internal",
        releaseName: versionCode === 100 ? "1.0.0" : "1.0.1",
        versionCode,
        state: "RELEASE_LIFECYCLE_STATE_PUBLISHED",
      }];
    },
  };
  const resolveNotifiers = () => [{
    async send(event: NotificationEvent): Promise<void> {
      events.push(event);
    },
  }];

  try {
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      0,
    );

    versionCode = 101;
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      1,
    );
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      0,
    );
    assert.equal(events.length, 1);
    assert.equal(events[0]?.kind, "internal-deployed");
    assert.equal(events[0]?.previous, null);
    assert.equal(events[0]?.release.releaseName, "1.0.1");
    assert.equal(events[0]?.release.versionCode, 101);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("production에 새 버전이 처음부터 PUBLISHED로 나타나면 internal 배포가 아닌 게시 알림을 만든다", async () => {
  const directory = await mkdtemp(join(tmpdir(), "play-review-ping-"));
  const config: Config = {
    pollIntervalSeconds: 900,
    stateFile: join(directory, "state.json"),
    apps: [{ packageName: "com.example.app", tracks: ["production"] }],
  };
  let versionCode = 100;
  const events: NotificationEvent[] = [];
  const client = {
    async listReleases(): Promise<ReleaseObservation[]> {
      return [{
        packageName: "com.example.app",
        track: "production",
        releaseName: "1.0.0",
        versionCode,
        state: "RELEASE_LIFECYCLE_STATE_PUBLISHED",
      }];
    },
  };
  const resolveNotifiers = () => [{
    async send(event: NotificationEvent): Promise<void> {
      events.push(event);
    },
  }];

  try {
    await pollOnce(config, client, resolveNotifiers);
    versionCode = 101;
    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      1,
    );
    assert.equal(events.length, 1);
    assert.equal(events[0]?.kind, "published");
    assert.equal(events[0]?.release.versionCode, 101);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("internal 배포 알림에만 출시노트를 붙이고, 조회가 실패해도 알림은 보낸다", async () => {
  const directory = await mkdtemp(join(tmpdir(), "play-review-ping-"));
  const config: Config = {
    pollIntervalSeconds: 180,
    stateFile: join(directory, "state.json"),
    apps: [{ packageName: "com.example.app", tracks: ["internal", "production"] }],
  };
  let internalVersionCode = 100;
  let productionState: LifecycleState = "RELEASE_LIFECYCLE_STATE_IN_REVIEW";
  let notesFail = false;
  const noteRequests: Array<[string, string, number]> = [];
  const events: NotificationEvent[] = [];
  const client = {
    async listReleases(_packageName: string, track: string): Promise<ReleaseObservation[]> {
      return track === "internal"
        ? [{
          packageName: "com.example.app",
          track: "internal",
          releaseName: `1.0.${internalVersionCode - 100}`,
          versionCode: internalVersionCode,
          state: "RELEASE_LIFECYCLE_STATE_PUBLISHED",
        }]
        : [{
          packageName: "com.example.app",
          track: "production",
          releaseName: "1.0.0",
          versionCode: 100,
          state: productionState,
        }];
    },
    async getReleaseNotes(packageName: string, track: string, versionCode: number) {
      noteRequests.push([packageName, track, versionCode]);
      if (notesFail) throw new Error("edit 생성 실패");
      return [{ language: "ko-KR", text: "새 기능을 추가했어요." }];
    },
  };
  const resolveNotifiers = () => [{
    async send(event: NotificationEvent): Promise<void> {
      events.push(event);
    },
  }];
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    await pollOnce(config, client, resolveNotifiers);
    assert.equal(noteRequests.length, 0);

    internalVersionCode = 101;
    productionState = "RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED";
    await pollOnce(config, client, resolveNotifiers);
    assert.deepEqual(noteRequests, [["com.example.app", "internal", 101]]);
    const internalEvent = events.find((event) => event.kind === "internal-deployed");
    const approvedEvent = events.find((event) => event.kind === "approved");
    assert.deepEqual(internalEvent?.releaseNotes, [
      { language: "ko-KR", text: "새 기능을 추가했어요." },
    ]);
    assert.deepEqual(approvedEvent?.releaseNotes, []);

    notesFail = true;
    internalVersionCode = 102;
    await pollOnce(config, client, resolveNotifiers);
    assert.equal(events.length, 3);
    assert.deepEqual(events[2]?.releaseNotes, []);

    assert.equal(
      (await pollOnce(config, client, resolveNotifiers)).notifications,
      0,
    );
    assert.equal(events.length, 3);
  } finally {
    console.warn = originalWarn;
    await rm(directory, { recursive: true, force: true });
  }
});

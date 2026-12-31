import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { formatIosStoreMessage } from "../src/ios-store-message.js";
import { formatPlayDiscord, type NotificationEvent } from "../src/play-format.js";
import { embedStoreText } from "../src/discord-message.js";

const base = {
  packageName: "io.github.teamentry.letterbox", track: "production", releaseName: "1.0.0", versionCode: 4,
} as const;
test("Play status embeds preserve app, version, raw transition, track, release notes and color", () => {
  const events: NotificationEvent[] = [
    { kind: "rejected", previous: "RELEASE_LIFECYCLE_STATE_IN_REVIEW", release: { ...base, state: "RELEASE_LIFECYCLE_STATE_NOT_APPROVED" }},
    { kind: "published", previous: "RELEASE_LIFECYCLE_STATE_IN_REVIEW", release: { ...base, state: "RELEASE_LIFECYCLE_STATE_PUBLISHED" }},
    { kind: "approved", previous: "RELEASE_LIFECYCLE_STATE_IN_REVIEW", release: { ...base, state: "RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED" }},
    { kind: "internal-deployed", previous: null, release: { ...base, track: "internal", state: "RELEASE_LIFECYCLE_STATE_PUBLISHED" }, releaseNotes: [{ language: "ko-KR", text: "기존 기능 개선\n복구 경로 추가" }] },
  ];
  for (const [i, event] of events.entries()) {
    const payload = formatPlayDiscord(event);
    const card = payload.embeds[0];
    assert.equal(card.color, [0xe74c3c, 0x2ecc71, 0xf1c40f, 0x95a5a6][i]);
    assert.match(card.title, /LetterBox · Android/);
    assert.match(card.description, /버전 1\.0\.0 \(4\)/);
    assert.equal(card.footer?.text, `${event.release.packageName} · ${event.release.track}`);
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    if (event.previous) assert.ok(card.description.includes(event.previous.replace("RELEASE_LIFECYCLE_STATE_", "")) && card.description.includes(event.release.state.replace("RELEASE_LIFECYCLE_STATE_", "")));
    else assert.ok(card.description.includes("기존 기능 개선\n복구 경로 추가"));
  }
});
test("iOS status and TestFlight text split preserves all previous information", () => {
  const text = "LetterBox iOS 심사 상태 변경\n버전 1.0.0\n심사 중 → 심사 거절";
  const card = embedStoreText(text).embeds[0];
  assert.equal(card.title + "\n" + card.description, text);
  assert.equal(card.color, 0xe74c3c);
  const flight = "🧪 TestFlight 새 빌드 배포\nLetterBox iOS · TestFlight\n버전 1.0.0 (5)\n\n업데이트노트\n수정";
  const tf = embedStoreText(flight).embeds[0];
  assert.equal(tf.title + "\n" + tf.description, flight);
});

// The card branding changes independently from package/App Store IDs and routing.
test("Vinylog Play and iOS review cards use the current brand", () => {
  const payload = formatPlayDiscord({
    kind: "internal-deployed", previous: null,
    release: { packageName: "io.github.teamentry.musicstatics", track: "internal",
      releaseName: "1.1.0", versionCode: 21, state: "RELEASE_LIFECYCLE_STATE_PUBLISHED" },
    releaseNotes: [{ language: "ko-KR", text: "업데이트" }],
  });
  const card = payload.embeds[0];
  assert.equal(card.title, "Vinylog · Android — 🧪 Internal Testing 새 버전 배포");
  assert.equal(card.footer?.text, "io.github.teamentry.musicstatics · internal");
  assert.match(card.description, /버전 1\.1\.0 \(21\)/);
  assert.match(card.description, /업데이트/);
  const config = JSON.parse(readFileSync("wrangler.teamentry-musicstatics.jsonc", "utf8")
    .split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n"));
  assert.equal(config.name, "teamentry-musicstatics-ios-store-webhook");
  assert.equal(config.vars.APP_STORE_ID, "6842926287");
  assert.equal(config.vars.APP_NAME, "Vinylog");
  const ios = embedStoreText(formatIosStoreMessage(config.vars.APP_NAME,
    { id: "fixture", version: "1.1.0", state: "IN_REVIEW" }, "WAITING_FOR_REVIEW")).embeds[0];
  assert.equal(ios.title, "Vinylog iOS 심사 상태 변경");
  assert.match(ios.description, /심사 대기 → 심사 중/);
});

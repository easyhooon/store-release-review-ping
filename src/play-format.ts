// Node 전용 API와 google-auth-library를 쓰지 않는 순수 함수만 둔다. 로컬 CLI와 Cloudflare Worker가 함께 쓴다.
import { clip, colors, embed, type DiscordPayload } from "./discord-message.js";

import {
  isLifecycleState,
  type LifecycleState,
  type NotificationKind,
} from "./domain/lifecycle.js";

export interface ReleaseObservation {
  packageName: string;
  track: string;
  releaseName: string;
  versionCode: number;
  state: LifecycleState;
}

export interface ReleaseNote {
  language: string;
  text: string;
}

export interface NotificationEvent {
  kind: NotificationKind;
  previous: LifecycleState | null;
  release: ReleaseObservation;
  releaseNotes?: ReleaseNote[];
}

interface ReleaseListResponse {
  releases?: Array<{
    releaseName?: string;
    track?: string;
    activeArtifacts?: Array<{ versionCode?: number }>;
    releaseLifecycleState?: unknown;
  }>;
}

interface EditTrackResponse {
  releases?: Array<{
    versionCodes?: string[];
    releaseNotes?: Array<{ language?: string; text?: string }>;
  }>;
}

const titles: Record<NotificationKind, string> = {
  reviewing: "🟡 심사 중 확인",
  "internal-deployed": "🧪 Internal Testing 새 버전 배포",
  "action-required": "⚠️ 심사 전송 필요",
  approved: "✅ 심사 승인 완료 — 게시 대기",
  rejected: "🚨 심사 거절",
  published: "🚀 Google Play 게시 완료",
};

/** `applications.tracks.releases.list` 응답을 versionCode별 관측으로 편다. */
export function parseReleaseList(
  body: unknown,
  packageName: string,
  track: string,
): ReleaseObservation[] {
  return ((body as ReleaseListResponse).releases ?? []).flatMap((release) => {
    if (!isLifecycleState(release.releaseLifecycleState)) return [];
    const state = release.releaseLifecycleState;

    return (release.activeArtifacts ?? []).flatMap((artifact) => {
      if (!Number.isInteger(artifact.versionCode)) return [];

      return [
        {
          packageName,
          track: release.track ?? track,
          releaseName: release.releaseName ?? "이름 없음",
          versionCode: artifact.versionCode as number,
          state,
        },
      ];
    });
  });
}

/** edits.tracks.get 응답에서 versionCode가 든 릴리스의 출시노트를 꺼낸다. */
export function parseEditTrackReleaseNotes(body: unknown, versionCode: number): ReleaseNote[] {
  const release = ((body as EditTrackResponse).releases ?? []).find((candidate) =>
    (candidate.versionCodes ?? []).includes(String(versionCode))
  );
  return (release?.releaseNotes ?? []).flatMap((note) =>
    note.language && note.text
      ? [{ language: note.language, text: note.text }]
      : []
  );
}

export function formatMessage(event: NotificationEvent): string {
  const release = event.release;
  const lines = [
    `${titles[event.kind]}`,
    `${release.packageName} · ${release.track}`,
    `버전 ${release.releaseName} (${release.versionCode})`,
  ];
  if (event.previous) {
    lines.push(`${shortState(event.previous)} → ${shortState(release.state)}`);
  }
  const note = pickReleaseNote(event.releaseNotes ?? []);
  if (note) {
    lines.push("", "출시노트", note.text);
  }
  return lines.join("\n");
}

function pickReleaseNote(notes: ReleaseNote[]): ReleaseNote | undefined {
  return notes.find((note) => note.language === "ko-KR") ?? notes[0];
}

function shortState(state: LifecycleState): string {
  return state.replace("RELEASE_LIFECYCLE_STATE_", "");
}

const appNames: Record<string, string> = {
  "com.yeobee": "여비", "com.nexters.bandalart": "반다라트",
  "com.sharing.screen.android": "RemoteScreen", "io.github.teamentry.kiku": "키꾸",
  "io.github.teamentry.musicstatics": "ILoveMyTaste", "io.github.teamentry.letterbox": "LetterBox",
  "com.booth.home.lgvv": "Yeppi",
  "com.teamentry.senior": "광장",
};
const stateLabels: Record<LifecycleState, string> = {
  RELEASE_LIFECYCLE_STATE_UNSPECIFIED: "미확인",
  RELEASE_LIFECYCLE_STATE_DRAFT: "초안",
  RELEASE_LIFECYCLE_STATE_NOT_SENT_FOR_REVIEW: "심사 전송 전",
  RELEASE_LIFECYCLE_STATE_IN_REVIEW: "심사 중",
  RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED: "승인·게시 대기",
  RELEASE_LIFECYCLE_STATE_NOT_APPROVED: "심사 거절",
  RELEASE_LIFECYCLE_STATE_PUBLISHED: "게시 완료",
};
const trackLabels: Record<string, string> = { internal: "내부 테스트", production: "프로덕션", alpha: "비공개 테스트", beta: "공개 테스트" };

export function formatPlayDiscord(event: NotificationEvent): DiscordPayload {
  const r = event.release;
  const appName = Object.hasOwn(appNames, r.packageName) ? appNames[r.packageName] : r.packageName;
  const track = Object.hasOwn(trackLabels, r.track) ? trackLabels[r.track] : r.track;
  const title = `${appName} · Android — ${titles[event.kind]}`;
  const transition = event.previous
    ? `${stateLabels[event.previous]} (${shortState(event.previous)}) → ${stateLabels[r.state]} (${shortState(r.state)})`
    : `${stateLabels[r.state]} (${shortState(r.state)})`;
  const tail = ` (${r.versionCode}) · ${clip(track, 256)}\n${transition}`;
  const body = [`버전 ${clip(r.releaseName, 4096 - "버전 ".length - tail.length)}${tail}`];
  const note = pickReleaseNote(event.releaseNotes ?? []);
  if (note) body.push("", "출시노트", note.text);
  const color = event.kind === "published" ? colors.green : event.kind === "rejected" ? colors.red
    : event.kind === "reviewing" || event.kind === "approved" || event.kind === "action-required" ? colors.yellow : colors.neutral;
  return embed(title, body.join("\n"), color, `${r.packageName} · ${r.track}`);
}

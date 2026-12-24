// Discord only: keep one embed per event, no extra content or mentions.
export interface DiscordPayload {
  embeds: [{ title: string; description: string; color: number; footer?: { text: string }; url?: string }];
  allowed_mentions: { parse: [] };
}
export const colors = { green: 0x2ecc71, yellow: 0xf1c40f, red: 0xe74c3c, neutral: 0x95a5a6 };

// Use UTF-16 length and keep surrogate pairs whole; stricter than Discord's character limit.
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let kept = text.slice(0, limit - 1);
  if (/[\uD800-\uDBFF]$/.test(kept)) kept = kept.slice(0, -1);
  return kept + "…";
}

export function embed(title: string, description: string, color: number, footer?: string, url?: string): DiscordPayload {
  return {
    embeds: [{ title: clip(title, 256), description: clip(description, 4096) || " ", color,
      ...(footer ? { footer: { text: clip(footer, 1024) } } : {}), ...(url ? { url } : {}) }],
    allowed_mentions: { parse: [] },
  };
}

/** Existing iOS/TestFlight CLI and Worker text already has a title line and labelled details. */
export function embedStoreText(message: string): DiscordPayload {
  const [title, ...body] = message.split("\n");
  const transition = body.find((line) => line.includes(" → "))?.split(" → ").at(-1) ?? "";
  const color = /거절|REJECTED/.test(transition) ? colors.red
    : /배포 준비 완료|READY_FOR_(SALE|DISTRIBUTION)/.test(transition) ? colors.green
      : /심사|대기/.test(transition) ? colors.yellow : colors.neutral;
  return embed(title, body.join("\n"), color);
}

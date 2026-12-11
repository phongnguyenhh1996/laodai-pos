/**
 * Kênh báo của quầy (SPEC 4.12), tablet chạy app Android nghe:
 * - `created`: **điện thoại** vừa tạo một đơn (bấm tay hay giọng nói) ⇒ tablet kêu âm "tạo đơn" 3 lần;
 * - `said`: câu "Đã lưu: …" của một đơn giọng nói (máy nào gọi cũng phát) ⇒ tablet đọc to.
 * Không qua DB: tablet lỡ tin (mất mạng) thì không kêu / đọc bù. Tin chỉ để báo, không bao giờ đụng giỏ của tablet.
 */
export type Announce = { kind: 'created' } | { kind: 'said'; text: string };

export interface VoiceBus {
  /** Phát một tin. Lỗi bỏ qua (đơn đã lưu, chỉ mất tiếng báo). */
  announce(profileId: string, msg: Announce): Promise<void>;
  /** Nghe tin do **máy khác** cùng quầy phát (tin của chính máy này bị bỏ). Trả hàm hủy. */
  listen(profileId: string, fn: (msg: Announce) => void): () => void;
}

/** Nội dung tin: `from` để máy phát bỏ tin của chính nó (REST broadcast gửi tới cả kênh của máy phát). */
export type Announcement = Announce & { from: string };

export const ANNOUNCE_EVENT = 'announce';
export const announceTopic = (profileId: string) => `counter-announce-${profileId}`;

/** Đọc payload tin; sai dạng / của chính máy này ⇒ null. */
export function readAnnouncement(payload: unknown, self: string): Announce | null {
  const p = payload as { kind?: unknown; text?: unknown; from?: unknown } | null;
  if (!p || p.from === self) return null;
  if (p.kind === 'created') return { kind: 'created' };
  if (p.kind === 'said' && typeof p.text === 'string' && p.text.trim()) return { kind: 'said', text: p.text };
  return null;
}

/** Bản giả cho test: nhiều "máy" dùng chung một `FakeBusHub`, mỗi máy một `FakeBus`. */
export class FakeBusHub {
  private subs = new Set<{ profileId: string; from: string; fn: (msg: Announce) => void }>();
  sent: ({ profileId: string; from: string } & Announce)[] = [];

  device(from: string): VoiceBus {
    return {
      announce: async (profileId, msg) => {
        this.sent.push({ profileId, from, ...msg });
        for (const s of [...this.subs]) if (s.profileId === profileId && s.from !== from) s.fn(msg);
      },
      listen: (profileId, fn) => {
        const s = { profileId, from, fn };
        this.subs.add(s);
        return () => void this.subs.delete(s);
      },
    };
  }

  /** Số máy đang nghe kênh của quầy. */
  listeners(profileId: string): number {
    return [...this.subs].filter((s) => s.profileId === profileId).length;
  }
}

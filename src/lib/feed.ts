// Reading Aaron's YouTube channel. Shared by the site and by scripts/videos.mjs.
// YouTube publishes this feed for every channel, with no account or key,
// but it only holds the 15 newest videos.
export const FEED = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCWXDVtw6EhVyX-2zL0KmtKw';

export interface Video { id: string; title: string; date: string; description: string; short: boolean; hd?: boolean }

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const pick = (xml: string, tag: string) => unescape(xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? '').trim();

export function parseFeed(xml: string): Video[] {
    return xml.split('<entry>').slice(1).map((entry) => ({
        id: pick(entry, 'yt:videoId'),
        title: pick(entry, 'title').replace(/\s*#shorts\b/i, ''),
        date: pick(entry, 'published').slice(0, 10),
        description: pick(entry, 'media:description').split('\n')[0],
        short: entry.includes('/shorts/'),
    })).filter((v) => v.id && v.title);
}

export const thumb = (v: Video) => `https://i.ytimg.com/vi/${v.id}/${v.hd ? 'maxresdefault' : 'hqdefault'}.jpg`;

/** Older uploads have no large thumbnail, so ask before using it. */
async function hasLargeThumbnail(id: string) {
    const res = await fetch(`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, { method: 'HEAD', signal: AbortSignal.timeout(4_000) }).catch(() => null);
    return res?.ok ?? false;
}

/** The live feed merged over the saved list, newest first. Throws if YouTube can't be read. */
export async function mergeLive(saved: Video[]): Promise<Video[]> {
    const res = await fetch(FEED, { signal: AbortSignal.timeout(6_000) });
    if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
    const live = parseFeed(await res.text());
    if (!live.length) throw new Error('YouTube sent an empty list');
    const all = new Map(saved.map((v) => [v.id, v]));
    await Promise.all(live.map(async (v) => {
        all.set(v.id, { ...v, hd: all.get(v.id)?.hd ?? (await hasLargeThumbnail(v.id)) });
    }));
    return [...all.values()].sort((a, b) => b.date.localeCompare(a.date));
}

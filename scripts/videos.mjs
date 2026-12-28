// Saves the channel's current videos to src/data/videos.json. The site reads YouTube live;
// this copy keeps older videos once they drop off YouTube's 15-video feed.
// (Node runs the site's TypeScript directly, so both use the same feed reader.)
import { readFile, writeFile } from 'node:fs/promises';
import { mergeLive } from '../src/lib/feed.ts';

const file = new URL('../src/data/videos.json', import.meta.url);

export async function saveVideos() {
    const before = await readFile(file, 'utf8').catch(() => '[]');
    const videos = await mergeLive(JSON.parse(before));
    const after = JSON.stringify(videos, null, 1) + '\n';
    if (after !== before) await writeFile(file, after);
    return { total: videos.length, changed: after !== before };
}

if (import.meta.main) console.log(await saveVideos());

import saved from '../data/videos.json';
import notes from '../data/video-notes.json';
import { mergeLive, type Video } from './feed';

export { thumb, type Video } from './feed';
/** shape: width divided by height, for a video that isn't widescreen. */
export interface Note { description?: string; festivals?: string[]; shape?: number }

// Keep the answer for a few minutes, so browsing locally doesn't ask YouTube on every click.
let cache: { at: number; videos: Video[] } | undefined;

/** Every video, newest first. If YouTube is down, the page still works from the saved list. */
export async function getVideos(): Promise<Video[]> {
    if (cache && Date.now() - cache.at < 5 * 60_000) return cache.videos;
    try {
        const videos = await mergeLive(saved);
        cache = { at: Date.now(), videos };
        return videos;
    } catch (err) {
        console.warn('Using the saved video list:', err instanceof Error ? err.message : err);
        return saved;
    }
}

export const noteFor = (id: string): Note => (notes as Record<string, Note>)[id] ?? {};
export const longDate = (d: string | Date) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const minutesToRead = (text = '') => Math.max(1, Math.round(text.split(/\s+/).length / 230));

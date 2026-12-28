// Lists every photo in S3 with its size, so pages can reserve the right space.
//
//   npm run photos
//
// Each place is a folder of numbered files (iceland/icelandfinal-1.jpg, -2, -3...).
// The script counts up until a number is missing, so after uploading more photos
// you only have to run it again.
import { readFile, writeFile } from 'node:fs/promises';

const BUCKET = 'https://aaronanidjar.s3.amazonaws.com';
const OUT = new URL('../src/data/places.json', import.meta.url);
const PLACES = [
    { slug: 'iceland', name: 'Iceland', prefix: 'iceland/icelandfinal-' },
    { slug: 'hawaii', name: 'Hawaii', prefix: 'hawaii/hawaiibestphotos' },
    { slug: 'acadia', name: 'Acadia', prefix: 'acadia/acadiafinal-' },
    { slug: 'utah', name: 'Utah', prefix: 'utah/arizonafinal-' },
    { slug: 'cr', name: 'Costa Rica', prefix: 'costa rica/crfinal-' },
    { slug: 'assateague', name: 'Assateague', prefix: 'assateague/assateaguefinal-' },
];

/** Does the camera data say this photo is stored sideways? */
function isTurned(buf, at) {
    const t = at + 10, le = buf.toString('latin1', t, t + 2) === 'II';
    const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
    const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
    const dir = t + u32(t + 4);
    for (let k = 0; k < u16(dir); k++) {
        const entry = dir + 2 + k * 12;
        if (u16(entry) === 0x0112) return u16(entry + 8) >= 5; // 5 to 8 mean "rotate 90 degrees"
    }
    return false;
}

/** A JPEG is a chain of blocks, each starting with its length. Hop along the chain,
 *  reading only the start of each block, until the one that holds width and height. */
export async function jpegSize(read) {
    let start = 0, buf = await read(0), pos = 2, turned = false;
    for (let hops = 0; hops < 200; hops++) {
        if (pos + 16 > start + buf.length) buf = await read((start = pos));
        const i = pos - start, marker = buf[i + 1], length = buf.readUInt16BE(i + 2);
        if (buf[i] !== 0xff) break;
        if (marker === 0xe1 && buf.toString('latin1', i + 4, i + 8) === 'Exif') turned = isTurned(buf, i);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
            const h = buf.readUInt16BE(i + 5), w = buf.readUInt16BE(i + 7);
            return turned ? { w: h, h: w } : { w, h };
        }
        pos += 2 + length;
    }
    throw new Error('not a JPEG this script understands');
}

// Only a few downloads at a time: S3 stops answering if you open dozens at once.
let free = 10;
const queue = [];
async function polite(job) {
    if (free > 0) free--;
    else await new Promise((go) => queue.push(go));
    try { return await job(); } finally {
        const next = queue.shift();
        if (next) next(); else free++;
    }
}

async function read(url, start, tries = 4) {
    try {
        const res = await fetch(url, {
            headers: { Range: `bytes=${start}-${start + 24_575}` }, signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 403 || res.status === 404) return null;
        if (!res.ok) throw new Error(`${res.status} for ${url}`);
        return Buffer.from(await res.arrayBuffer());
    } catch (err) {
        if (tries > 1) return read(url, start, tries - 1);
        throw err;
    }
}

async function main() {
    // Photos measured on an earlier run are not fetched again. Delete places.json to start over.
    const saved = JSON.parse(await readFile(OUT, 'utf8').catch(() => '[]'));
    const known = new Map(saved.flatMap((p) => p.photos.map((x) => [x.url, x])));

    const probe = (url) => polite(async () => {
        if (known.has(url)) return known.get(url);
        const first = await read(url, 0);
        if (!first) return null;
        const photo = { url, ...(await jpegSize((at) => (at === 0 ? first : read(url, at)))) };
        known.set(url, photo);
        return photo;
    });

    async function place({ slug, name, prefix }) {
        const photos = [];
        for (let n = 1; ; n += 8) {
            const batch = await Promise.all(Array.from({ length: 8 }, (_, k) => probe(`${BUCKET}/${encodeURI(prefix)}${n + k}.jpg`)));
            const end = batch.indexOf(null);
            photos.push(...(end < 0 ? batch : batch.slice(0, end)));
            if (end >= 0) return { slug, name, photos };
        }
    }

    const results = await Promise.allSettled(PLACES.map(place));
    const places = results.map((r, i) => r.status === 'fulfilled' && r.value.photos.length
        ? r.value
        // A place that failed keeps what is known so far, in order, so the next run can carry on.
        : { slug: PLACES[i].slug, name: PLACES[i].name, photos: [...known.values()].filter((x) => x.url.includes(encodeURI(PLACES[i].prefix)))
            .sort((a, b) => a.url.localeCompare(b.url, 'en', { numeric: true })) });
    await writeFile(OUT, JSON.stringify(places, null, 1) + '\n');
    for (const p of places) console.log(`${p.name}: ${p.photos.length} photos (${p.photos.filter((x) => x.h > x.w).length} portrait)`);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) { console.error(`Some photos could not be read (${failed.reason.message}). Run it again to finish.`); process.exitCode = 1; }
}

if (import.meta.main) await main();

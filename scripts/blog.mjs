// Publishes notes from Obsidian to the website.
//
//   npm run blog:setup         make the two folders in your vault, with a template note in each
//   npm run blog:preview       copy ticked notes into the site on this computer, publish nothing
//   npm run blog               copy ticked notes, then commit and push them (Vercel does the rest)
//   npm run blog:auto on|off   do that by itself every five minutes
//
// Only notes whose "publish" box is ticked are ever copied. Untick it and the note comes down.
// Everything written goes in src/content/obsidian, which belongs to this script: don't edit it by hand.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import YAML from 'yaml';
import { Problem, firstWords, readNote, slugify, toMarkdown } from './obsidian.mjs';
import { saveVideos } from './videos.mjs';

const site = fileURLToPath(new URL('..', import.meta.url));
const out = join(site, 'src/content/obsidian');
const FOLDER = '05 Website';
const PREFIX = 'Obsidian: ';     // starts every commit this script makes
const KINDS = ['art', 'video', 'film', 'tv', 'music', 'book', 'other'];

/** A reason to stop everything, said in plain words. */
class Stop extends Error {}

const today = () => new Date().toLocaleDateString('en-CA');     // 2026-12-27
const inVault = (vault, ...path) => join(vault, FOLDER, ...path);

function findVault() {
    if (process.env.BLOG_VAULT) return process.env.BLOG_VAULT;
    let vaults;
    try {
        vaults = Object.values(JSON.parse(readFileSync(join(homedir(), 'Library/Application Support/obsidian/obsidian.json'), 'utf8')).vaults);
    } catch { throw new Stop('I couldn\'t find an Obsidian vault on this computer. Open Obsidian once and try again.'); }
    // the vault with the website folder, or else the one used last
    vaults.sort((a, b) => b.ts - a.ts);
    const vault = (vaults.find((v) => existsSync(inVault(v.path))) ?? vaults[0])?.path;
    if (!vault) throw new Stop('Obsidian has no vaults yet.');
    return vault;
}

function walk(folder) {
    return readdirSync(folder, { withFileTypes: true }).flatMap((f) =>
        f.name.startsWith('.') ? [] : f.isDirectory() ? walk(join(folder, f.name)) : [join(folder, f.name)]);
}

const listOut = () => existsSync(out) ? walk(out) : [];

/** Makes src/content/obsidian match the ticked notes. Nothing is written until every note has been read. */
async function sync() {
    const vault = findVault();
    let files;
    try { files = walk(vault); } catch (error) {
        throw new Stop(error.code === 'EPERM' || error.code === 'EACCES'
            ? `macOS won't let me read ${vault}. Allow it in System Settings, Privacy & Security, Files and Folders.`
            : `I can't read your vault at ${vault}.`);
    }
    for (const name of ['Articles', 'Favorites']) {
        if (!existsSync(inVault(vault, name))) throw new Stop(`There is no "${FOLDER}/${name}" folder in your vault. Run: npm run blog:setup`);
    }
    let strictLineBreaks = false;
    try { strictLineBreaks = !!JSON.parse(readFileSync(join(vault, '.obsidian/app.json'), 'utf8')).strictLineBreaks; } catch { /* the default */ }

    const problems = [], warnings = [], notes = [];
    const attempt = async (file, work) => {
        try { await work(); } catch (error) {
            if (!(error instanceof Problem)) throw error;
            problems.push(`"${basename(file, '.md')}" was skipped: ${error.message}.`);
        }
    };

    // First find every ticked note, so notes can link to each other.
    for (const [kind, folder] of [['articles', 'Articles'], ['favorites', 'Favorites']]) {
        for (const file of files.filter((f) => f.startsWith(inVault(vault, folder) + '/') && f.endsWith('.md'))) {
            await attempt(file, () => {
                const { props, body } = readNote(readFileSync(file, 'utf8'));
                if (props.publish !== true) return;
                const name = basename(file, '.md');
                const title = String(props.title || name);
                const slug = slugify(String(props.slug || title));
                if (!slug) throw new Problem('its title has no letters or numbers to make a web address from');
                if (existsSync(join(site, 'src/content', kind, `${slug}.md`)) || notes.some((n) => n.kind === kind && n.slug === slug)) {
                    throw new Problem(`the site already has something at "${slug}". Change its title or add a slug property`);
                }
                notes.push({ kind, file, name, title, slug, props, body });
            });
        }
    }

    const pictures = new Map(), pages = new Map();      // path in the site → contents
    const findPicture = (name) => {
        const wanted = name.normalize('NFC').toLowerCase();
        const matches = files.filter((f) => basename(f).normalize('NFC').toLowerCase() === basename(wanted));
        const file = matches.find((f) => f.normalize('NFC').toLowerCase().endsWith('/' + wanted.replace(/^(\.?\.\/)+/, ''))) ?? matches[0];
        if (!file) throw new Problem(`it uses a picture that isn't in your vault: "${name}"`);
        const original = readFileSync(file);
        // The name includes a fingerprint of the picture, so it is only converted again if it changes.
        const id = `${slugify(basename(file).replace(/\.\w+$/, '')) || 'picture'}-${createHash('sha256').update(original).digest('hex').slice(0, 8)}.webp`;
        return { id, name, original, path: join(out, 'images', id) };
    };
    const convertPicture = async ({ name, original, path }) => {
        if (pictures.has(path)) return;
        if (existsSync(path)) return void pictures.set(path, null);
        try {
            // At most 2000 pixels, and without the hidden details cameras add, such as where it was taken.
            pictures.set(path, await sharp(original, { animated: true }).autoOrient().resize({ width: 2000, withoutEnlargement: true }).webp({ quality: 84 }).toBuffer());
        } catch { throw new Problem(`I couldn't open the picture "${name}"`); }
    };

    for (const { kind, file, name, title, slug, props, body } of notes) {
        await attempt(file, async () => {
            const used = [];
            const picture = (wanted) => { const p = findPicture(wanted); used.push(p); return `../images/${p.id}`; };
            const property = (value) => {       // [[photo.jpg]], photo.jpg or a web address
                const text = String([value].flat(2)[0]).replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim();
                return /^https?:/.test(text) ? { url: text } : { file: picture(text) };
            };
            const target = join(out, kind, `${slug}.md`);
            const old = existsSync(target) ? readNote(readFileSync(target, 'utf8')).props : {};
            let md = toMarkdown(body, {
                picture, strictLineBreaks,
                article: (wanted) => {
                    const found = notes.find((n) => n.kind === 'articles' && n.name.toLowerCase() === basename(wanted).toLowerCase());
                    return found && `/articles/${found.slug}`;
                },
                warn: (text) => warnings.push(`"${name}": ${text}.`),
            });
            const front = { title };

            if (kind === 'articles') {
                front.date = String(props.date || old.date || today()).slice(0, 10);
                if (!/^\d{4}-\d\d-\d\d$/.test(front.date) || isNaN(new Date(front.date))) throw new Problem('its date should look like 2026-12-27');
                md = md.replace(/^# (.+?)\s*\n/, (line, heading) => heading.trim() === title ? '' : line).trimStart();
                if (!md) throw new Problem('it is empty');
                front.excerpt = String(props.excerpt || firstWords(md));
                if (props.cover) { const cover = property(props.cover); if (cover.url) front.coverUrl = cover.url; else front.cover = cover.file; }
            } else {
                for (const field of ['by', 'year', 'link']) if (props[field]) front[field] = String(props[field]);
                if (front.link && !/^https?:\/\/\S+\.\S+$/.test(front.link)) throw new Problem('its link should start with https://');
                front.kind = String(props.kind || 'other').toLowerCase();
                if (!KINDS.includes(front.kind)) throw new Problem(`its kind should be one of: ${KINDS.join(', ')}`);
                // the picture is the "image" property, or else the first one in the note
                const first = md.match(/!\[[^\]]*\]\((\.\.\/images\/[^)]+)\)/);
                if (props.image) {
                    const image = property(props.image);
                    if (image.url) throw new Problem('its image should be a picture in your vault, not a web address');
                    front.image = image.file;
                } else if (first) { front.image = first[1]; md = md.replace(first[0], '').trimStart(); }
                front.added = String(old.added || today()).slice(0, 10);
            }
            for (const p of used) await convertPicture(p);
            pages.set(target, `---\n${YAML.stringify(front, { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN' })}---\n${md}`);
        });
    }

    const changes = [];
    const wanted = new Map([...pictures, ...pages]);
    for (const [path, contents] of wanted) {
        const isNew = !existsSync(path);
        if (contents === null || (!isNew && readFileSync(path).equals(Buffer.from(contents)))) continue;
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, contents);
        if (path.endsWith('.md')) changes.push(`${isNew ? 'added' : 'updated'} ${basename(path, '.md')}`);
    }
    const stale = listOut().filter((path) => !wanted.has(path));
    if (problems.length) {
        // A skipped note may be one of these, so leave its published copy alone until it is fixed.
        const kept = stale.filter((p) => p.endsWith('.md')).map((p) => basename(p, '.md'));
        if (kept.length) warnings.push(`Nothing was taken down until the problem above is fixed. Still on the site: ${kept.join(', ')}.`);
    } else {
        for (const path of stale) {
            rmSync(path);
            if (path.endsWith('.md')) changes.push(`removed ${basename(path, '.md')}`);
        }
    }
    return { changes, problems, warnings, count: pages.size };
}

const git = (...args) => execFileSync('git', args, {
    cwd: site, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
}).trim();

/** Pushing sends every commit on the branch, so make sure the only new ones are ours. */
function checkGit() {
    const branch = git('branch', '--show-current');
    if (branch !== 'main') throw new Stop(`The site is on the "${branch}" branch, and only "main" goes live. Nothing was published. Run: git switch main`);
    try { git('fetch', '--quiet', 'origin', 'main'); } catch { throw new Stop('I couldn\'t reach GitHub. Nothing was published.'); }
    const [behind, ahead] = git('rev-list', '--left-right', '--count', 'origin/main...HEAD').split(/\s+/).map(Number);
    if (ahead && git('log', '--format=%s', 'origin/main..HEAD').split('\n').some((subject) => !subject.startsWith(PREFIX))) {
        throw new Stop('You have commits that aren\'t on GitHub yet, and publishing would send them too. Run git push first if they are ready.');
    }
    if (behind) {
        try { git('merge', '--ff-only', '--quiet', 'origin/main'); } catch { throw new Stop('GitHub has newer changes that don\'t fit with yours. Run git pull, then try again.'); }
    }
}

function pushChanges() {
    const ours = ['src/content/obsidian', 'src/data/videos.json'];
    mkdirSync(out, { recursive: true });
    git('add', '--all', '--', ...ours);
    const files = git('diff', '--cached', '--name-status', '--no-renames', '--', ...ours).split('\n').filter(Boolean).map((line) => line.split('\t'));
    if (files.length) {
        const words = { A: 'add', M: 'update', D: 'remove' };
        const pages = files.filter(([, path]) => path.endsWith('.md')).map(([status, path]) => `${words[status] ?? 'update'} ${basename(path, '.md')}`);
        // naming the files means anything else you have staged stays out of this commit
        git('commit', '--quiet', '-m', PREFIX + (pages.join(', ') || 'save the video list'), '--', ...files.map(([, path]) => path));
    }
    if (git('rev-list', '--count', 'origin/main..HEAD') === '0') return false;
    try { git('push', '--quiet', 'origin', 'main'); } catch (error) {
        throw new Stop(`It is committed, but GitHub refused the push. Run it again later.\n${error.stderr ?? ''}`);
    }
    return true;
}

const TEMPLATES = {
    Articles: `---
publish: false
date:
excerpt:
cover:
---
Copy this note to start an article. The note's name becomes the title.

Tick **publish** when it is ready. Everything else is optional:

- **date** is the day you first publish, unless you fill it in.
- **excerpt** is the opening of the article, unless you write one.
- **cover** is a picture for the top, such as [[photo.jpg]].

Paste pictures anywhere. For a YouTube video, write ![](the link). %%Text between these signs never leaves Obsidian.%%
`,
    Favorites: `---
publish: false
by:
year:
kind: art
link:
---
Copy this note for each thing you love. The note's name becomes its title.

Paste a picture in and it goes in a frame, or put a YouTube link in **link** with **kind** set to video and it plays on the wall. Anything else is listed by name, linked if you gave it a link.

**kind** is one of: ${KINDS.join(', ')}. Anything you write here goes on the label.
`,
};

function setup() {
    const vault = findVault();
    for (const [folder, text] of Object.entries(TEMPLATES)) {
        mkdirSync(inVault(vault, folder), { recursive: true });
        const note = inVault(vault, folder, `Template ${folder === 'Articles' ? 'article' : 'favorite'}.md`);
        if (existsSync(note)) console.log(`Already there: ${note}`);
        else { writeFileSync(note, text); console.log(`Made: ${note}`); }
    }
}

const LABEL = 'com.aaronanidjar.blog';
const plist = join(homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);
const log = join(homedir(), 'Library/Logs', `${LABEL}.log`);

/** launchd is the part of macOS that runs things on a timer. It reads this small file. */
function auto(choice) {
    const off = () => { try { execFileSync('launchctl', ['bootout', `gui/${userInfo().uid}/${LABEL}`], { stdio: 'ignore' }); } catch { /* wasn't on */ } };
    if (choice === 'on') {
        findVault();
        const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        mkdirSync(join(plist, '..'), { recursive: true });
        writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${[process.execPath, fileURLToPath(import.meta.url), 'publish', '--auto'].map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>StartInterval</key><integer>300</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`);
        off();
        execFileSync('launchctl', ['bootstrap', `gui/${userInfo().uid}`, plist]);
        console.log(`On. Ticked notes go live by themselves, about five minutes after you stop typing.\nWhat it did is written in ${log}`);
    } else if (choice === 'off') {
        off();
        rmSync(plist, { force: true });
        console.log('Off. Use npm run blog to publish.');
    } else console.log(`Automatic publishing is ${existsSync(plist) ? 'on' : 'off'}. Change it with: npm run blog:auto on (or off)`);
}

/** Shows a macOS notification, but not the same one twice in a row. */
function notify(text) {
    const last = join(site, '.git', 'blog-last-notice');
    if (existsSync(last) && readFileSync(last, 'utf8') === text) return;
    writeFileSync(last, text);
    if (text) execFileSync('osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "Your website"', '-e', 'end run', text]);
}

function stillTyping() {
    const folder = inVault(findVault());
    return existsSync(folder) && walk(folder).some((f) => Date.now() - statSync(f).mtimeMs < 5 * 60_000);
}

function report({ changes, problems, warnings, count }) {
    for (const line of [...problems, ...warnings]) console.log(`! ${line}`);
    console.log(changes.length ? changes.map((c) => c[0].toUpperCase() + c.slice(1)).join('\n') : `No changes. ${count} ticked ${count === 1 ? 'note' : 'notes'}.`);
}

async function publish(byItself) {
    if (byItself && stillTyping()) return;
    checkGit();
    const result = await sync();
    await saveVideos().catch(() => { /* the site reads YouTube itself, so this can wait */ });
    const pushed = pushChanges();
    if (byItself) {
        if (pushed || result.problems.length) console.log(new Date().toLocaleString()), report(result);
        notify(result.problems[0] ?? (pushed && result.changes.length ? `Published: ${result.changes.join(', ')}` : ''));
        return;
    }
    report(result);
    console.log(pushed ? 'Sent to GitHub. It should be live in a minute or two.' : 'The site is already up to date.');
}

if (import.meta.main) {
    const [command, option] = process.argv.slice(2);
    try {
        if (command === 'setup') setup();
        else if (command === 'auto') auto(option);
        else if (command === 'preview') {
            report(await sync());
            console.log('Nothing was published. See it with: npm run dev');
        } else if (command === 'publish') await publish(option === '--auto');
        else console.log('Use: npm run blog, blog:preview, blog:setup or blog:auto');
    } catch (error) {
        if (!(error instanceof Stop)) throw error;
        console.error(error.message);
        if (option === '--auto') notify(error.message);
        process.exitCode = 1;
    }
}

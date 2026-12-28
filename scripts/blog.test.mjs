// npm test. The second half publishes for real, but from a made-up vault to a made-up GitHub in a temp folder.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Problem, firstWords, readNote, slugify, toMarkdown } from './obsidian.mjs';

const convert = (text, options) => toMarkdown(text, {
    picture: (name) => `PIC/${name}`, article: (name) => name === 'Public' ? '/articles/public' : undefined, ...options,
}).trimEnd();

test('pictures, links, videos and highlights', () => {
    assert.equal(convert('![[a b.png]] ![[c.jpg|300]] ![[d.jpg|A dog]] ![e|200](my%20pic.png)'), '![](PIC/a b.png) ![](PIC/c.jpg) ![A dog](PIC/d.jpg) ![e](PIC/my pic.png)');
    assert.equal(convert('[[Public]] [[Public#Part|here]] [[Private]] [[Private|that]] [x](Private.md) [y](Public.md) [z](https://a.com/b.md)'),
        '[Public](/articles/public) [here](/articles/public) Private that x [y](/articles/public) [z](https://a.com/b.md)');
    assert.match(convert('![](https://youtu.be/abcdefghijk)'), /youtube-nocookie\.com\/embed\/abcdefghijk/);
    assert.equal(convert('a ==b c== d, https://x.com/?a==1&b==2'), 'a <mark>b c</mark> d, https://x.com/?a==1&b==2');
    assert.equal(convert('> [!tip] Try it\n> now'), '> **Try it**  \n> now');
});

test('private comments never get out, even around code', () => {
    assert.equal(convert('a %%secret `code` more secret%% b'), 'a  b');
    assert.equal(convert('a\n\n%%\n```js\nsecret\n```\nsecret\n%%\n\n<!-- secret -->b'), 'a\n\n\n\nb');
    assert.throws(() => convert('a %%secret, never closed'), Problem);
});

test('code is left exactly as written', () => {
    const code = '```md\n[[Private]] ==x== %%y%%\nz\n```';
    assert.equal(convert(code), code);
    assert.equal(convert('use `[[x]]` and `%%`'), 'use `[[x]]` and `%%`');
});

test('single returns stay as new lines', () => {
    assert.equal(convert('a\nb\n\nc'), 'a  \nb\n\nc');
    assert.equal(convert('a\nb', { strictLineBreaks: true }), 'a\nb');
});

test('small helpers', () => {
    assert.equal(slugify("Café & Bob's  notes!"), 'cafe-bobs-notes');
    assert.deepEqual(readNote('---\r\npublish: true\r\n---\r\nhi'), { props: { publish: true }, body: 'hi' });
    assert.deepEqual(readNote('---\n---\nhi'), { props: {}, body: 'hi' });
    assert.equal(firstWords('# Head\n\n![x](y)\n\nA *b* [c](d).\n\nMore'), 'A b c.');
});

// ---- the whole thing ----
const root = mkdtempSync(join(tmpdir(), 'blog-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
const vault = join(root, 'vault'), site = join(root, 'site'), github = join(root, 'github.git'), out = join(site, 'src/content/obsidian');
const here = fileURLToPath(new URL('.', import.meta.url));
const git = (...args) => execFileSync('git', ['-C', site, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (...args) => {
    const { stdout, stderr, status } = spawnSync(process.execPath, [join(site, 'scripts/blog.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, BLOG_VAULT: vault } });
    return { text: stdout + stderr, status };
};
const note = (path, text) => writeFileSync(join(vault, '05 Website', path), text);
const live = () => execFileSync('git', ['-C', github, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' }).split('\n').filter((f) => f.startsWith('src/content/obsidian'));

test('publishing from start to finish', async (t) => {
    mkdirSync(join(vault, '99 Assets'), { recursive: true });
    mkdirSync(join(site, 'scripts'), { recursive: true });
    mkdirSync(join(site, 'src/content/articles'), { recursive: true });
    mkdirSync(join(site, 'src/data'), { recursive: true });
    for (const f of ['blog.mjs', 'obsidian.mjs']) cpSync(join(here, f), join(site, 'scripts', f));
    writeFileSync(join(site, 'scripts/videos.mjs'), 'export async function saveVideos() {}');   // no YouTube in tests
    writeFileSync(join(site, 'src/data/videos.json'), '[]\n');
    writeFileSync(join(site, 'src/content/articles/by-hand.md'), 'mine');
    writeFileSync(join(site, '.gitignore'), 'node_modules\n');
    symlinkSync(join(here, '../node_modules'), join(site, 'node_modules'));
    execFileSync('git', ['init', '--quiet', '--bare', '-b', 'main', github]);
    execFileSync('git', ['init', '--quiet', '-b', 'main', site]);
    git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.com');
    git('remote', 'add', 'origin', github); git('add', '-A'); git('commit', '-qm', 'start'); git('push', '-q', 'origin', 'main');
    await sharp({ create: { width: 3000, height: 1500, channels: 3, background: '#3377aa' } }).withExif({ IFD0: { Copyright: 'HIDDEN' } }).jpeg().toFile(join(vault, '99 Assets/My photo.jpg'));

    await t.test('without the folders it explains what to do', () => assert.match(run('publish').text, /npm run blog:setup/));
    await t.test('setup makes templates, and nothing is published until a box is ticked', () => {
        assert.equal(run('setup').status, 0);
        note('Articles/Template article.md', 'my own version');
        assert.match(run('setup').text, /Already there/);
        assert.equal(readFileSync(join(vault, '05 Website/Articles/Template article.md'), 'utf8'), 'my own version');
        note('Articles/Draft.md', '---\npublish: false\n---\nsecret');
        assert.match(run('publish').text, /already up to date/);
        assert.deepEqual(live(), []);
    });
    await t.test('a ticked note goes live with its picture', async () => {
        note('Articles/First post.md', '---\npublish: true\ntags: [private]\ncover: "[[My photo.jpg]]"\n---\nHello [[Draft]] and [[2026-01-01]].\n\n![[My photo.jpg]]');
        note('Articles/2026-01-01.md', '---\npublish: true\n---\nA day.');
        note('Favorites/Song.md', '---\npublish: true\nkind: music\nlink: https://youtu.be/abcdefghijk\n---\n');
        note('Favorites/Painting.md', '---\npublish: true\nkind: art\nby: Someone\nyear: 1939\n---\n![[My photo.jpg]]\nOil.');
        assert.match(run('publish').text, /Sent to GitHub/);
        const files = live();
        assert.equal(files.length, 5);
        const post = readFileSync(join(out, 'articles/first-post.md'), 'utf8');
        assert.match(post, /Hello Draft and \[2026-01-01\]\(\/articles\/2026-01-01\)/);
        assert.doesNotMatch(post, /private/);
        assert.match(readFileSync(join(out, 'favorites/painting.md'), 'utf8'), /image: "\.\.\/images\/my-photo-\w{8}\.webp"[\s\S]*---\nOil\./);
        const picture = await sharp(join(out, 'images', readdirSync(join(out, 'images'))[0])).metadata();
        assert.equal(picture.width, 2000);
        assert.equal(picture.exif, undefined);
    });
    await t.test('running it again does nothing', () => {
        const before = git('rev-parse', 'HEAD');
        assert.match(run('publish').text, /already up to date/);
        assert.equal(git('rev-parse', 'HEAD'), before);
    });
    await t.test('your other work is never committed', () => {
        writeFileSync(join(site, 'src/content/articles/by-hand.md'), 'edited');
        writeFileSync(join(site, 'staged.txt'), 'x'); git('add', 'staged.txt');
        note('Articles/First post.md', '---\npublish: true\n---\nHello again.');
        assert.match(run('publish').text, /Updated first-post/);
        assert.equal(git('show', '--name-only', '--format=', 'HEAD'), 'src/content/obsidian/articles/first-post.md');
        assert.match(git('status', '--porcelain'), /A {2}staged\.txt/);
        git('reset', '-q', '--hard');
    });
    await t.test('a note with a mistake is skipped, and nothing comes down because of it', () => {
        note('Articles/First post.md', '---\npublish: true\n---\n![[missing.png]]');
        const { text } = run('publish');
        assert.match(text, /"First post" was skipped: it uses a picture that isn't in your vault/);
        assert.match(text, /Still on the site: first-post/);
        assert.ok(live().includes('src/content/obsidian/articles/first-post.md'));
    });
    await t.test('it will not replace an article written by hand', () => {
        note('Articles/First post.md', '---\npublish: true\n---\nFine.');
        note('Articles/By hand.md', '---\npublish: true\n---\nClash');
        assert.match(run('preview').text, /already has something at "by-hand"/);
        rmSync(join(vault, '05 Website/Articles/By hand.md'));
    });
    await t.test('unticking takes a note down, picture included', () => {
        for (const n of ['Articles/First post.md', 'Articles/2026-01-01.md', 'Favorites/Painting.md']) note(n, '---\npublish: false\n---\nx');
        assert.match(run('publish').text, /Removed first-post/);
        assert.deepEqual(live(), ['src/content/obsidian/favorites/song.md']);
    });
    await t.test('a missing vault deletes nothing', () => {
        const { status, text } = spawnSync(process.execPath, [join(site, 'scripts/blog.mjs'), 'publish'], { encoding: 'utf8', env: { ...process.env, BLOG_VAULT: join(root, 'gone') } });
        assert.equal(status, 1);
        assert.ok(existsSync(join(out, 'favorites/song.md')));
    });
    await t.test('it stops if pushing would send your own commits, or on another branch', () => {
        git('commit', '-q', '--allow-empty', '-m', 'my own work');
        assert.match(run('publish').text, /commits that aren't on GitHub yet/);
        git('switch', '-qc', 'redesign');
        assert.match(run('publish').text, /only "main" goes live/);
    });
});

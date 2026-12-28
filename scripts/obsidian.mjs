// Turns the text of one Obsidian note into Markdown the website understands.
// No files or network here, so it is easy to test: see blog.test.mjs.
import YAML from 'yaml';

/** Something the writer needs to fix. The note is skipped and the message is shown. */
export class Problem extends Error {}

export const slugify = (text) => text.normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Splits a note into its properties (the block between --- lines at the top) and its text. */
export function readNote(raw) {
    const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const top = text.match(/^---\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/);
    if (!top) return { props: {}, body: text };
    let props;
    try { props = YAML.parse(top[1] ?? '') ?? {}; } catch { throw new Problem('its properties at the top are not readable'); }
    return { props, body: text.slice(top[0].length) };
}

const isPicture = (name) => /\.(png|jpe?g|webp|gif|avif|svg|tiff?)$/i.test(name);
const youtubeId = (url) => url.match(/(?:youtu\.be\/|[?&]v=|\/(?:embed|shorts|live)\/)([\w-]{11})/)?.[1];
const decode = (path) => { try { return decodeURIComponent(path); } catch { return path; } };

/**
 * picture(name) returns the address of a picture on the site.
 * article(name) returns the address of a published note, or nothing if the note is private.
 */
export function toMarkdown(body, { picture, article, warn = () => {}, strictLineBreaks = false }) {
    // Set code aside first so nothing below changes it, and drop private comments.
    // One pattern does both: whichever starts first wins, so code inside a comment is dropped too.
    const code = [];
    const setAside = (text) => `\0${code.push(text) - 1}\0`;
    let md = body.replaceAll('\0', '').replace(
        /^[ \t>]*(`{3,}|~{3,}).*\n[\s\S]*?(?:^[ \t>]*\1[`~]*[ \t]*$|(?![\s\S]))|(`+)(?!`)[^\n]*?(?<!`)\2(?!`)|%%[\s\S]*?%%|<!--[\s\S]*?-->/gm,
        (found) => /^(%%|<!--)/.test(found) ? '' : setAside(found),
    );
    if (/%%|<!--/.test(md)) throw new Problem('it has a comment that is opened with %% (or <!--) and never closed');

    // Finished pictures are set aside too, or the next rule would translate them a second time.
    const image = (words, name) => setAside(`![${words}](${picture(name)})`);
    const link = (target, words) => {
        const [name] = target.split('#');
        const address = name && article(name.replace(/\.md$/i, ''));
        return address ? `[${words}](${address})` : words;
    };

    md = md
        // ![](youtube link) plays in the page
        .replace(/!\[([^\]\n]*)\]\((https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^)\s]+)\)/g, (all, title, url) => {
            const id = youtubeId(url);
            return id ? `<iframe src="https://www.youtube-nocookie.com/embed/${id}" title="${title.replace(/["<>&]/g, '') || 'YouTube video'}" loading="lazy" allowfullscreen></iframe>` : all;
        })
        // ![[picture.png]] and ![[picture.png|a description]]; a number after | is only a size
        .replace(/!\[\[([^\]|\n]+?)\\?(?:\|([^\]\n]*))?\]\]/g, (_, name, words = '') => {
            if (isPicture(name)) return image(/^[\dx]*$/.test(words) ? '' : words, name.trim());
            warn(`left out the embedded note or file "${name}"`);
            return '';
        })
        // ![description](picture in the vault)
        .replace(/!\[([^\]\n]*)\]\((?!\w+:)<?([^)>\n]+)>?\)/g, (_, words, path) => image(words.replace(/\|[\dx]+$/, ''), decode(path)))
        // [[Note]] and [[Note#Heading|words]]
        .replace(/\[\[([^\]|\n]+?)\\?(?:\|([^\]\n]*))?\]\]/g, (_, target, words) => link(target, words || target.replace(/^#/, '').replace(/#/g, ', ')))
        // [words](Note.md)
        .replace(/\[([^\]\n]*)\]\((?!\w+:|\/|#)<?([^)>\n]+?\.md(?:#[^)>\n]*)?)>?\)/g, (_, words, target) => link(decode(target), words))
        // > [!note] Title
        .replace(/^([ \t>]*>[ \t]*)\[!(\w+)\][+-]?[ \t]*(.*)$/gm, (_, quote, kind, title) => `${quote}**${title || kind[0].toUpperCase() + kind.slice(1)}**`)
        .replace(/(?<![\w=/])==(?=\S)([^\n]*?\S)==(?![\w=])/g, '<mark>$1</mark>')
        .replace(/[ \t]\^[\w-]+$/gm, '');       // block ids, which only mean something in Obsidian

    // Obsidian shows a single return as a new line, plain Markdown doesn't. Two spaces make it one.
    if (!strictLineBreaks) md = md.replace(/(\S)\n(?=[ \t]*\S)/g, '$1  \n');

    return md.replace(/\0(\d+)\0/g, (_, i) => code[i]).trim() + '\n';
}

/** The first real paragraph, cut to about 200 characters. */
export function firstWords(md) {
    const plain = md.replace(/^(`{3,}|~{3,})[\s\S]*?^\1/gm, '').split(/\n\s*\n/)
        .filter((p) => !/^\s*(#|\||[-*+] |\d+\. |>|---)/.test(p))
        .map((p) => p.replace(/!\[[^\]]*\]\([^)]*\)|<[^>]+>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]|\b_|_\b/g, '').replace(/\s+/g, ' ').trim())
        .find(Boolean) ?? '';
    return plain.length <= 200 ? plain : plain.slice(0, 200).replace(/\s+\S*$/, '') + '…';
}

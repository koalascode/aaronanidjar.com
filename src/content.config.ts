import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// A collection is a folder of Markdown files that all share the same fields.
// If a file is missing one, the build stops and says which file and which field.

// Articles and favorites come from two places: their own folder, for files written by hand, and
// obsidian/, which scripts/blog.mjs fills. Either way the file's name is its web address.
const withObsidian = (folder: string) => glob({
    base: './src/content',
    pattern: [`${folder}/*.md`, `obsidian/${folder}/*.md`],
    generateId: ({ entry }) => entry.split('/').at(-1)!.replace(/\.md$/, ''),
});

const articles = defineCollection({
    loader: withObsidian('articles'),
    schema: ({ image }) => z.object({
        title: z.string(),
        date: z.coerce.date(),
        excerpt: z.string().default(''),
        cover: image().optional(),      // a picture stored next to the article
        coverUrl: z.url().optional(),   // or one hosted elsewhere
    }),
});

const projects = defineCollection({
    loader: glob({ pattern: '*.md', base: './src/content/projects' }),
    schema: ({ image }) => z.object({
        title: z.string(),
        years: z.string(),
        medium: z.string(),             // what it's made of, like a museum label
        order: z.number(),
        image: image().optional(),      // no picture is fine: it gets a wall label instead
        links: z.array(z.object({ label: z.string(), href: z.url() })).default([]),
        earlier: z.boolean().default(false),
    }),
});

const favorites = defineCollection({
    loader: withObsidian('favorites'),
    schema: ({ image }) => z.object({
        title: z.string(),
        by: z.string().optional(),
        year: z.coerce.string().optional(),
        kind: z.enum(['art', 'video', 'film', 'tv', 'music', 'book', 'other']).default('other'),
        link: z.url().optional(),
        image: image().optional(),
        added: z.coerce.date(),
    }),
});

export const collections = { articles, projects, favorites };

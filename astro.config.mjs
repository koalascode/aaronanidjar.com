import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';

export default defineConfig({
    site: 'https://www.aaronanidjar.com',
    // Most pages are built once. The homepage and videos page are rebuilt by Vercel at most
    // once an hour, which is how new YouTube uploads show up without a new deploy.
    adapter: vercel({ isr: { expiration: 60 * 60 }, imageService: true }),
    // Lets Vercel resize the S3 originals (some are 13 MB) to what each screen needs.
    image: { domains: ['aaronanidjar.s3.amazonaws.com'] },
    devToolbar: { enabled: false },
    // Old addresses keep working.
    redirects: {
        '/programming': '/projects',
        '/social': '/projects',
        '/film': '/videos',
        '/milestonesfilm': '/videos',
        '/festivals': '/videos',
        '/photo': '/photos',
        '/photo/[place]': '/photos/[place]',
        '/blog': '/articles',
        '/blog/[slug]': '/articles/[slug]',
        '/other': '/',
    },
});

// @ts-check
import { defineConfig } from 'astro/config';

export default defineConfig({
  // The GitHub Pages build (.github/workflows/pages.yml) serves the site from
  // a sub-path. Dev and the e2e suite keep the root, so no check sees a path
  // written from '/': build every public path from import.meta.env.BASE_URL.
  site: process.env.PAGES_SITE,
  base: process.env.PAGES_BASE ?? '/',
  // Off for the e2e suite (DEMO_NO_TOOLBAR, see apps/e2e/playwright.config.ts);
  // `vp run dev` keeps it. The toolbar is a second program in the page under
  // test: its audit fetches every same-origin <img> (the seed's sample.png) to
  // weigh it, and a reload or a close while that fetch is in flight is logged
  // to the page's console as an error ("Error while running audit's match
  // function: TypeError: Load failed" in WebKit, which adds one of its own for
  // the cancelled fetch). The suite fails a test on any console error.
  devToolbar: { enabled: !process.env.DEMO_NO_TOOLBAR },
  vite: {
    server: {
      // Set by the e2e suite (see apps/e2e/playwright.config.ts): a port Vite
      // cannot bind is an error rather than a move to another port, which
      // Playwright would not be watching. `vp run dev` keeps Vite's default.
      strictPort: Boolean(process.env.DEMO_STRICT_PORT),
    },
    optimizeDeps: {
      // Keep the linked workspace package out of the pre-bundle cache so
      // `vp pack --watch` rebuilds show up in the dev server immediately.
      exclude: ['@neditor/core'],
    },
  },
});

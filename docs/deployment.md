# GitHub Pages deployment

The site is a single static page: the ladder editor at the base path. Vite builds `web/dist`; no server, credentials, or runtime storage are needed. The default base path is `/VEX_PLC/`, the GitHub Pages project subpath for `PerryHighCS/VEX_PLC`. The published site is served at the root of the custom domain `plc.mycode.run`, so the Pages workflow sets `VITE_BASE_PATH` to `/` for both the build and the Playwright run; built with the default, its scripts and styles would load from `/VEX_PLC/` and fail. For another domain or repository name, set `VITE_BASE_PATH` the same way. The domain is set in **Settings → Pages → Custom domain**; with the GitHub Actions source, no `CNAME` file is needed.

The repository is currently private, but the published site is public. GitHub Pages availability for a private organization repository depends on the organization's plan. Check that Pages is available before deployment; do not change repository visibility automatically. See [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages).

1. Once, before the first deployment: in repository **Settings → Pages**, select **GitHub Actions** as the publishing source. Until then the deploy job fails.
2. Merge reviewed source changes into `main`. This starts the **GitHub Pages** workflow. It can also be run by hand on `main` from the **Actions** tab.
3. The workflow installs locked dependencies, runs native/web checks, builds the website, and runs Chromium end-to-end tests at the site's base path before uploading and deploying the artifact. CI on branches and pull requests runs them under the project subpath.
4. Confirm the workflow succeeds and inspect its deployment URL.

See [GitHub's custom workflow guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). The deployment job uses the `github-pages` environment and Pages/OIDC permissions; validation jobs have read-only repository access.

Every merge to `main` publishes the site, so a published version has passed the automated checks but not necessarily hardware acceptance. CI also runs on pushes and pull requests. Physical Brain testing and the VEX toolchain build remain separate release checks.

Playwright uses its [webServer configuration](https://playwright.dev/docs/test-webserver) to serve the production build. CI installs Chromium/system dependencies following [Playwright CI guidance](https://playwright.dev/docs/ci). Failure reports are retained for seven days.

## Code scanning

`.github/workflows/codeql.yml` runs CodeQL on the C++ and TypeScript sources for pushes to `main`, pull requests into `main`, and once a week. It replaces CodeQL default setup, which also scanned the workflow files but only on pull requests that changed one, so code scanning on other pull requests could not find that configuration and blocked them. Keep default setup off in **Settings → Code security**: GitHub refuses results from this workflow while default setup is on.

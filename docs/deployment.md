# GitHub Pages deployment

The site is static, with two pages: the ladder editor at the base path and the MakersDeck converter at `makersdeck/`. Vite builds `web/dist`; no server, credentials, or runtime storage are needed. The default base path is `/VEX_PLC/` for `PerryHighCS/VEX_PLC`. For a custom domain or another repository name, set `VITE_BASE_PATH` consistently for the build and Playwright run.

The repository is currently private. GitHub Pages availability for a private organization repository depends on the organization's plan. Check that Pages is available before deployment; do not change repository visibility automatically. See [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages).

1. Merge reviewed source changes into `main`.
2. In repository **Settings → Pages**, select **GitHub Actions** as the publishing source.
3. Run the **GitHub Pages** workflow manually on `main`.
4. The workflow installs locked dependencies, runs native/web checks, builds the website, and runs Chromium end-to-end tests under the project subpath before uploading and deploying the artifact.
5. Confirm the workflow succeeds and inspect its deployment URL.

See [GitHub's custom workflow guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages). The deployment job uses the `github-pages` environment and Pages/OIDC permissions; validation jobs have read-only repository access.

Deployment is deliberately manual until the hardware MVP has passed acceptance. Enable push-to-main deployment when the release is ready. CI runs on pushes and pull requests regardless. Physical Brain testing and the VEX toolchain build remain separate release checks.

Playwright uses its [webServer configuration](https://playwright.dev/docs/test-webserver) to serve the production build. CI installs Chromium/system dependencies following [Playwright CI guidance](https://playwright.dev/docs/ci). Failure reports are retained for seven days.

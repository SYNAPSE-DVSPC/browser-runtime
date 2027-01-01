# Public website hosting

The Browser Runtime public website is live on Vercel at **[https://browser-runtime-nu.vercel.app/](https://browser-runtime-nu.vercel.app/)**. Vercel builds the standalone site from this repository using `vercel.json` and `npm run build:site`; the public output is `build/site/`. The website is independent of the npm SDK release and does not require a database or server-side secrets.

## Optional alternative host: Cloudflare Pages

Create a Pages project from the existing SYNAPSE-DVSPC/browser-runtime GitHub repository. The repository is private, so authorize Cloudflare's GitHub integration to access that repository. Visitors only receive the static files from site/; they do not need GitHub access. Cloudflare Pages supports GitHub-connected deployments and monorepo root directories, so the SDK repository can remain on main while the website is deployed independently.

Use these settings:

| Setting | Value |
|---|---|
| Production branch | main |
| Framework preset | None |
| Root directory (advanced) | site |
| Build command | Leave blank |
| Build output directory | . |

The site is plain HTML, CSS, JavaScript and static assets. A push that changes site/ can be deployed by Pages without building or publishing the SDK. Cloudflare Pages can also create preview deployments for changes before production.

### Keep deployments independent in the monorepo

By default, Cloudflare Pages starts a build for any repository change. After creating the project, open **Settings → Build → Build watch paths** and set:

| Field | Value |
|---|---|
| Include paths | `site/*` |
| Exclude paths | Leave empty |

This makes the marketing-site project rebuild only when files under `site/` change. SDK-only changes elsewhere in the repository will not trigger a public website deployment.

The documentation cards link to GitHub's rendered Markdown pages under `docs/public/` on the repository's `main` branch. This keeps the public docs readable and current independently of npm publication or mutable `latest`/`beta` dist-tags. Keep these canonical links synchronized in `site/docs.html`, `site/security.html`, `site/team.html` and `tests/site_server.py`. The npm package remains a separate install/distribution channel; its docs are available inside each published tarball.

### Setup

1. Open [Cloudflare Dashboard](https://dash.cloudflare.com/) and go to **Workers & Pages**.
2. Choose **Create application → Pages → Import an existing Git repository**.
3. Authorize access to the SYNAPSE-DVSPC/browser-runtime GitHub repository.
4. Set the project configuration using the table above, then deploy.
5. Cloudflare assigns a *.pages.dev address. A custom domain can be connected later.

The site/_headers file carries the public website's security and cache headers. The custom site/404.html is used for missing pages.

## Separation boundary

- The website lives in site/ and is deployed independently.
- The website is deliberately excluded from the @gc_synapse/browser-runtime npm tarball.
- The SDK CI package verifier rejects any accidental inclusion of site/ or the old root index.html.
- The local development launcher still serves the public website from the source checkout and serves the Playground separately at /playground/.
- The hosted Playground is not part of this website deployment yet. Current calls to action lead to the public scoped npm package instead of linking visitors to private repository source. When the Playground receives its own deployment, update the CTA targets to that public URL.
- The npm package homepage metadata points to the live Vercel website at https://browser-runtime-nu.vercel.app/. If the deployment URL or custom domain changes, update package.json, README.md, this guide, scripts/check-release.mjs, tests/site_server.py and the canonical/og:url values in the site pages together.

## References

- [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)
- [Deploy a static HTML site](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/)
- [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
- [Cloudflare Pages monorepos](https://developers.cloudflare.com/pages/configuration/monorepos/)

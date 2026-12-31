# Public website hosting

The Browser Runtime public website is live at **[https://browser-runtime.udoedimek3.workers.dev/](https://browser-runtime.udoedimek3.workers.dev/)**. Its source is a separate static deployment rooted at **site/**. It does not require the SDK build, Node.js, a package install, a database or server-side secrets.

## Optional free static-hosting alternative: Cloudflare Pages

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

The documentation cards use version-pinned UNPKG URLs for files under docs/public/. They currently target the latest published SDK version, @gc_synapse/browser-runtime@0.5.7. When a later SDK version is published, update the pinned URLs in site/docs.html, site/security.html and site/team.html, update the corresponding assertion in tests/site_server.py, and redeploy the site. Do not point these URLs at an unpublished source version.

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
- The npm package homepage metadata now points to the live public website at https://browser-runtime.udoedimek3.workers.dev/. If the deployment URL or custom domain changes, update package.json, README.md, this guide and the canonical/og:url values in the site pages together.

## References

- [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)
- [Deploy a static HTML site](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/)
- [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
- [Cloudflare Pages monorepos](https://developers.cloudflare.com/pages/configuration/monorepos/)

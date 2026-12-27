# Public website hosting

The Browser Runtime public website is a separate static deployment. Its complete deployable root is **site/**. It does not require the SDK build, Node.js, a package install, a database or server-side secrets.

## Recommended free host: Cloudflare Pages

Create a Pages project from the existing SYNAPSE-DVSPC/browser-runtime GitHub repository. Cloudflare Pages supports GitHub-connected deployments and monorepo root directories, so the SDK repository can remain on main while the website is deployed independently.

Use these settings:

| Setting | Value |
|---|---|
| Production branch | main |
| Framework preset | None |
| Root directory (advanced) | site |
| Build command | Leave blank |
| Build output directory | . |

The site is plain HTML, CSS, JavaScript and static assets. A push that changes site/ can be deployed by Pages without building or publishing the SDK. Cloudflare Pages can also create preview deployments for changes before production.

### Setup

1. Open [Cloudflare Dashboard](https://dash.cloudflare.com/) and go to **Workers & Pages**.
2. Choose **Create application → Pages → Import an existing Git repository**.
3. Authorize access to the SYNAPSE-DVSPC/browser-runtime GitHub repository.
4. Set the project configuration using the table above, then deploy.
5. Cloudflare assigns a *.pages.dev address. A custom domain can be connected later.

The site/_headers file carries the public website's security and cache headers. The custom site/404.html is used for missing pages.

## Separation boundary

- The website lives in site/ and is deployed independently.
- The website is deliberately excluded from the browser-runtime npm tarball.
- The SDK CI package verifier rejects any accidental inclusion of site/ or the old root index.html.
- The local development launcher still serves the public website from the source checkout and serves the Playground separately at /playground/.
- Until the Playground receives its own hosted deployment, the public website's Playground links point to the Playground source in GitHub. Update those links to the hosted Playground URL when that deployment is ready.
- Keep the npm homepage metadata on the repository README until the public Pages URL or custom domain has actually been created; then update package.json and package-lock.json together if the package metadata is changed.

## References

- [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)
- [Deploy a static HTML site](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/)
- [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
- [Cloudflare Pages monorepos](https://developers.cloudflare.com/pages/configuration/monorepos/)

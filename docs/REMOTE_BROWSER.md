# Remote browser
A real Chromium runs on your server; `remoteBrowser(element, { url, token })` shows it and sends input.

    npx playwright install chromium
    npm run browser                                    # prints the token
    npm run build && python3 ide/serve.py              # then open localhost:8080/ide/browser.html

In the IDE, press 🌐 Web after `npm run browser` (tested: it connects and shows a frame).

Tested on a local test site: form sign-in, session cookie, back, pop-up window, confirm dialog, private-address blocking, bad token.
Implemented but untested: forward, tab buttons, paste, wheel, prompt, file upload, download, saved logins (`BROWSER_STATE`, single user only).
Not supported: audio, passkeys/WebAuthn, camera and mic, HTTP basic-auth prompts, extensions, devtools, bookmarks, history list, find, zoom, print. Some sites refuse sign-in from automated browsers. It cannot reach servers inside the in-browser runtime.

## Before exposing it
It listens on localhost only. In production: add TLS and per-user authentication, run it in a container with an egress firewall (the built-in private-address block does not cover WebSockets or DNS rebinding), and limit memory and CPU.

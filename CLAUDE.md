# PhotoMark

## Git workflow

- Always commit and push straight to `main`.
- No pull requests and no feature branches on this project.

## Fedora package

- `npm run build:fedora` writes the `.rpm` to `releases/fedora/`. That folder is tracked in git.
- Always commit and push the new `.rpm` to `main` whenever it's rebuilt.

## About page

- Shared About page from AboutKit (`/Users/hardusb/Documents/Coding Projects/AboutKit`), synced into `public/aboutkit/` (don't edit it there).
- This app's changelog and licences live in `about-page.json`. Before each release: update it and run `python3 -I "/Users/hardusb/Documents/Coding Projects/AboutKit/tools/aboutkit.py" sync`.

# PhotoMark

## Git workflow

- Always commit and push straight to `main`.
- No pull requests and no feature branches on this project.

## Fedora package

- `npm run build:fedora` writes the `.rpm` to `releases/fedora/`. That folder is tracked in git.
- Always commit and push the new `.rpm` to `main` whenever it's rebuilt.

# Contributing to LocalDrop

Thanks for helping improve LocalDrop. This project is a self-hosted Electron desktop app for Windows and macOS that sends photos, videos, and large files directly between trusted family computers.

Please read and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Report bugs and suggest features

Use [GitHub Issues](https://github.com/loquetis/LocalDrop/issues):

- **Bugs:** open a bug report with the LocalDrop version, operating system, steps to reproduce, expected vs actual behavior, and logs or screenshots when you have them.
- **Features:** open a feature request describing the problem, the change you want, and any alternatives you considered.

Do not open public issues for security problems. Follow [SECURITY.md](SECURITY.md) instead.

## Development workflow

1. Fork [loquetis/LocalDrop](https://github.com/loquetis/LocalDrop) and clone your fork.
2. Create a branch from `main` for your change.
3. Install dependencies and run the checks below.
4. Commit focused changes with a clear message.
5. Push the branch to your fork and open a pull request against `main`.
6. Fill in the pull request template, including related issues and how you tested.

## Build, run, and test

From the repository root:

```bash
npm install
npm run typecheck
npm test
npm run build
```

- `npm run typecheck` runs the TypeScript projects for the renderer, Electron processes, and tests.
- `npm test` runs the Vitest suite in `tests/`.
- `npm run build` typechecks, builds the React renderer, and bundles the Electron main and preload processes.
- `npm run dev` starts the Vite renderer on port 5173.
- `npm run preview` previews the production renderer build.
- `npm run dist` builds the app and packages installers with electron-builder (`nsis` + `portable` on Windows, `dmg` + `zip` on macOS).

Please run `npm run typecheck`, `npm test`, and `npm run build` before opening a pull request.

## Coding style

- TypeScript with `strict` mode. Keep unused locals and parameters out of the code.
- Match the existing style: 2-space indentation, single quotes, and semicolons.
- Put renderer UI in `src/`, Electron main/preload and transfer logic in `electron/`, and tests in `tests/`.
- Prefer small, focused pull requests.

## Code of Conduct

Participation in this project is governed by the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md).

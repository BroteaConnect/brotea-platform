# __PROJECT_NAME__

React (Vite + TypeScript) app generated from Brotea's `react` stack.

```bash
npm install
npm run dev      # local dev server
npm run build    # production build (CI runs this)
```

## Features

Features are installed with the Brotea template factory:

```bash
brotea add <feature> --app .
```

Each feature drops its code under `src/features/<name>/` and registers itself
in `src/features/registry.tsx`. See the repo's `feature-templates/` for the
catalog and `brotea.json` for what is installed here.

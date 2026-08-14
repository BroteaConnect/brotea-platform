// Shared dependency-cruiser configuration. Four rules an auditor can defend:
// no cycles, no orphan modules, no production code pulling from
// devDependencies, no imports of undeclared packages.
module.exports = {
  forbidden: [
    {
      name: 'sin-ciclos',
      severity: 'error',
      comment: 'An import cycle makes it impossible to reason about load order.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'sin-huerfanos',
      severity: 'warn',
      comment: 'A module nobody imports: either it is an entry point or it is dead code.',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts)$',
          '\\.d\\.ts$',
          '(^|/)(astro|vite|tsconfig)\\.config\\.(js|cjs|mjs|ts)$',
          '(^|/)src/pages/',
          '(^|/)src/locales/',
          '(^|/)(jobs|pb)/',
          '(^|/)public/',
        ],
      },
      to: {},
    },
    {
      name: 'sin-dev-en-produccion',
      severity: 'error',
      comment: 'Production code pulling from a devDependency: it blows up at build time.',
      from: { pathNot: '\\.(test|spec)\\.(js|mjs|ts|tsx)$' },
      to: { dependencyTypes: ['npm-dev'] },
    },
    {
      name: 'sin-deps-sin-declarar', // lang-sweep: allow — rule name read by normalize.mjs and the fixtures; renaming is its own commit
      severity: 'error',
      comment: 'Import of a package that is not in package.json: works locally, fails in CI.',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(wt-[^/]+|dist|\\.astro|node_modules)/' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { extensions: ['.ts', '.tsx', '.js', '.mjs', '.astro'] },
  },
};

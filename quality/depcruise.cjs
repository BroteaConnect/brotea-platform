// Configuración compartida de dependency-cruiser. Cuatro reglas que un auditor
// puede defender: ni ciclos, ni módulos huérfanos, ni código de producción
// tirando de devDependencies, ni imports de paquetes sin declarar.
module.exports = {
  forbidden: [
    {
      name: 'sin-ciclos',
      severity: 'error',
      comment: 'Un ciclo de imports hace imposible razonar sobre el orden de carga.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'sin-huerfanos',
      severity: 'warn',
      comment: 'Módulo que nadie importa: o es un punto de entrada o es código muerto.',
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
      comment: 'Código de producción tirando de una devDependency: revienta en el build.',
      from: { pathNot: '\\.(test|spec)\\.(js|mjs|ts|tsx)$' },
      to: { dependencyTypes: ['npm-dev'] },
    },
    {
      name: 'sin-deps-sin-declarar',
      severity: 'error',
      comment: 'Import de un paquete que no está en package.json: va en local y falla en CI.',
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

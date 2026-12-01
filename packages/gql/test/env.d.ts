// `app/` reads `import.meta.client`, `.server` and `.dev`. Nuxt declares them in
// `nuxt/dist/app/types/augments.d.ts`, but this project (`tsconfig.test.json`) is not a Nuxt
// app and never loads that file; it used to typecheck only because @nuxt/test-utils dragged an
// older Nuxt's types into the program, which is the second copy of Nuxt that is now gone.
// Declared here, the specs' `app/` imports typecheck on their own.
interface ImportMeta {
  readonly client: boolean;
  readonly server: boolean;
  readonly dev: boolean;
}

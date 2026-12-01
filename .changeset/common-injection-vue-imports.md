---
"@directorkit/common": patch
---

`app/utils/injection.ts` imports `hasInjectionContext`, `inject` and `provide` from `vue` explicitly
instead of relying on auto-imports, so the file is valid where Nuxt's auto-import is not applied (a
unit spec, a non-Nuxt program that compiles the layer's source). No behaviour change.

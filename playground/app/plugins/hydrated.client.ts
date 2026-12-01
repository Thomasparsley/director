// Marks the document once the Vue app has finished hydrating. Server-rendered controls
// are in the DOM — and clickable/fillable — before their handlers and v-model bindings
// exist, so an e2e action that lands in that window is silently lost. Specs wait on this
// through `gotoHydrated` (e2e/helpers.ts); no page needs its own marker.
//
// Two signals, both required: `app:mounted` fires once `app.mount()` returns, but an async
// page under <Suspense> can still be hydrating then; `app:suspense:resolve` fires once the
// Suspense tree has resolved, which can in turn happen before mount returns.
export default defineNuxtPlugin((nuxtApp) => {
  let mounted = false;
  let resolved = false;
  const mark = () => {
    if (mounted && resolved) document.documentElement.dataset.hydrated = "true";
  };

  nuxtApp.hook("app:mounted", () => {
    mounted = true;
    mark();
  });
  nuxtApp.hook("app:suspense:resolve", () => {
    resolved = true;
    mark();
  });
});

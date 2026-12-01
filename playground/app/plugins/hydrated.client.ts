// Marks the document once the Vue app has finished hydrating. Server-rendered controls
// are in the DOM — and clickable/fillable — before their handlers and v-model bindings
// exist, so an e2e action that lands in that window is silently lost. `app:mounted`
// fires after every page and component under the app has mounted. Specs wait on this
// through `gotoHydrated` (e2e/helpers.ts); no page needs its own marker.
export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.hook("app:mounted", () => {
    document.documentElement.dataset.hydrated = "true";
  });
});

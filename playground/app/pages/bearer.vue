<script setup lang="ts">
import { ref } from "vue";

import { useIdentity } from "#layers/director-identity/app/kit/nuxt";

// Two instances on one page: the default (cookie markers, booted by plugins/identity.ts) and
// "bearer" (an in-memory token, booted by plugins/identityBearer.ts). They share no state.
const defaults = useIdentity();
const bearer = useIdentity("bearer");

// Destructured out of the groups: Vue unwraps only top-level refs from `<script setup>`.
const { status: defaultStatus } = defaults.session;
const { status: bearerStatus } = bearer.session;
const { user: bearerUser, isAuthorized: bearerAuthorized } = bearer.viewer;

const username = ref("");
const password = ref("");
const error = ref<string | null>(null);
const busy = ref(false);

async function signIn() {
  error.value = null;
  busy.value = true;
  try {
    const result = await bearer.login({ username: username.value, password: password.value });
    if (!result.success) {
      error.value = "Login failed: the mock backend accepts bearer / bearer.";
    }
  }
  finally {
    busy.value = false;
  }
}

async function signOut() {
  await bearer.logout();
}
</script>

<template>
  <div class=":uno: flex flex-col gap-6">
    <h2 class=":uno: text-sm font-semibold vtext-1">
      Bearer instance
    </h2>
    <p class=":uno: text-gray-600 dark:text-gray-300">
      A second identity instance named <code>bearer</code>, beside the default one. Its token is
      held in memory (<code>createInMemoryTokens</code>), so it writes no cookie and does not
      survive a reload. Sign in with <code>bearer</code> / <code>bearer</code>.
    </p>

    <p
      data-testid="default-status"
      class=":uno: text-sm vtext-2"
    >
      Default instance: <strong>{{ defaultStatus }}</strong>
    </p>
    <p
      data-testid="bearer-status"
      class=":uno: text-sm vtext-2"
    >
      Bearer instance: <strong>{{ bearerStatus }}</strong>
    </p>

    <template v-if="bearerAuthorized">
      <p
        data-testid="bearer-user"
        class=":uno: text-sm vtext-1"
      >
        Signed in as <strong>{{ bearerUser?.name }}</strong> ({{ bearerUser?.email }})
      </p>
      <div>
        <DButton
          data-testid="bearer-signout"
          @click="signOut"
        >
          Sign out
        </DButton>
      </div>
    </template>

    <form
      v-else
      class=":uno: flex flex-col gap-3 max-w-xs"
      @submit.prevent="signIn"
    >
      <label class=":uno: flex flex-col gap-1 text-sm vtext-2">
        Username
        <input
          v-model="username"
          name="bearer-username"
          autocomplete="off"
          class=":uno: border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-transparent vtext-1"
        >
      </label>

      <label class=":uno: flex flex-col gap-1 text-sm vtext-2">
        Password
        <input
          v-model="password"
          type="password"
          name="bearer-password"
          autocomplete="off"
          class=":uno: border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-transparent vtext-1"
        >
      </label>

      <div>
        <DButton
          color="primary"
          type="submit"
          data-testid="bearer-signin"
          :disabled="busy"
        >
          Sign in as bearer
        </DButton>
      </div>

      <p
        v-if="error"
        role="alert"
        class=":uno: text-sm text-red-600 dark:text-red-400"
      >
        {{ error }}
      </p>
    </form>
  </div>
</template>

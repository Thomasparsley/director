<script setup lang="ts">
import { ref } from "vue";

import { PasskeyErrorResults } from "#layers/director-identity/app/kit/errors";
import { useIdentity } from "#layers/director-identity/app/kit/nuxt";

import { usePlaygroundPasskey } from "../composables/usePlaygroundPasskey";

const identity = useIdentity();
// Destructured out of the groups rather than held as `identity.viewer`, because in a
// component that is required: Vue unwraps only top-level refs from `<script setup>`,
// so `viewer.isAuthorized` reaching the template would render the ref, not the boolean.
const { user, isAuthorized, isSessionSettled } = identity.viewer;
const { status: sessionStatus } = identity.session;
const passkey = usePlaygroundPasskey();

const username = ref("");
const password = ref("");
const error = ref<string | null>(null);
const busy = ref(false);

async function signIn() {
  error.value = null;
  busy.value = true;
  try {
    const result = await identity.login(
      username.value.includes("@")
        ? { email: username.value, password: password.value }
        : { username: username.value, password: password.value },
    );
    if (!result.success) {
      error.value = "Login failed — the mock backend accepts demo / demo.";
    }
  }
  finally {
    busy.value = false;
  }
}

async function signOut() {
  await identity.logout();
}

// A forced refresh, as a keep-alive dialog's "stay signed in" would send it. With several tabs open the
// layer serialises these behind a Web Lock, so the mock backend sees one request per browser profile.
const refreshStatus = ref<"idle" | "refreshing" | "done">("idle");

async function refreshNow() {
  refreshStatus.value = "refreshing";
  try {
    await identity.session.lifecycle?.refreshNow();
  }
  finally {
    refreshStatus.value = "done";
  }
}

/**
 * The passkey demo.
 *
 * `isAvailable()` is both halves of the question — configuration and browser capability —
 * and it is read after mount rather than during render: WebAuthn does not exist on the
 * server, so deciding on the server what to show would disagree with the client and trip a
 * hydration mismatch.
 */
const passkeySupported = ref(false);
const passkeyStatus = ref<string | null>(null);
const passkeyBusy = ref(false);

onMounted(() => {
  passkeySupported.value = passkey.isAvailable();
});

async function enrolPasskey() {
  passkeyStatus.value = null;
  passkeyBusy.value = true;

  try {
    const result = await passkey.enrol();

    passkeyStatus.value = result.success
      ? "Passkey enrolled."
      : describe(result.error);
  }
  finally {
    passkeyBusy.value = false;
  }
}

async function signInWithPasskey() {
  passkeyStatus.value = null;
  passkeyBusy.value = true;

  try {
    const result = await passkey.authenticate();

    // The assertion is where the layer stops: turning it into a session is this app's own
    // login flow, and the playground has a mock backend rather than one that mints tokens.
    passkeyStatus.value = result.success
      ? `Assertion signed (challenge ${result.value.challengeId}).`
      : describe(result.error);
  }
  finally {
    passkeyBusy.value = false;
  }
}

function describe(error: PasskeyErrorResults): string {
  switch (error) {
    case PasskeyErrorResults.Cancelled:
      // Not a failure: someone closed the prompt. Saying "cancelled" rather than "failed"
      // is the whole reason this value exists.
      return "Cancelled.";
    case PasskeyErrorResults.Unsupported:
      return "This browser cannot do WebAuthn.";
    case PasskeyErrorResults.NotConfigured:
      return "No passkey API configured.";
    default:
      return `Passkey error: ${error}`;
  }
}
</script>

<template>
  <div class=":uno: flex flex-col gap-6">
    <h2 class=":uno: text-sm font-semibold vtext-1">
      Identity session
    </h2>
    <p class=":uno: text-gray-600 dark:text-gray-300">
      <code>@directorkit/identity</code> demo — the plugin boots the session from the marker
      cookies, and the app supplies the backend through the <code>IdentityApi</code>
      interface in <code>app.config</code> (here: an in-browser mock, <code>demo</code> /
      <code>demo</code>). The session survives a reload.
    </p>

    <p class=":uno: text-sm vtext-2">
      Session status: <strong>{{ sessionStatus }}</strong>
    </p>

    <!--
      Three states, not two. Until the session settles, `isAuthorized` is `false` for
      "not known yet" exactly as it is for "no" — so claiming either answer here is how
      a returning visitor gets server-rendered a sign-in form they never lost.
    -->
    <p
      v-if="!isSessionSettled"
      data-testid="session-pending"
      class=":uno: text-sm vtext-2"
    >
      Checking your session…
    </p>

    <template v-else-if="isAuthorized">
      <p class=":uno: text-sm vtext-1">
        Signed in as <strong>{{ user?.name }}</strong>
        ({{ user?.email }})
      </p>

      <div class=":uno: flex gap-2">
        <DButton @click="signOut">
          Sign out
        </DButton>

        <DButton
          data-testid="refresh-session"
          :disabled="refreshStatus === 'refreshing'"
          @click="refreshNow"
        >
          Refresh session
        </DButton>

        <DButton
          v-if="passkeySupported"
          data-testid="passkey-enrol"
          :disabled="passkeyBusy"
          @click="enrolPasskey"
        >
          Enrol a passkey
        </DButton>
      </div>
    </template>

    <p
      v-if="refreshStatus !== 'idle'"
      data-testid="refresh-status"
      class=":uno: text-sm vtext-2"
    >
      Refresh: {{ refreshStatus }}
    </p>

    <div
      v-if="passkeyStatus"
      data-testid="passkey-status"
      class=":uno: text-sm vtext-2"
    >
      {{ passkeyStatus }}
    </div>

    <form
      v-if="isSessionSettled && !isAuthorized"
      class=":uno: flex flex-col gap-3 max-w-xs"
      @submit.prevent="signIn"
    >
      <label class=":uno: flex flex-col gap-1 text-sm vtext-2">
        Username
        <input
          v-model="username"
          name="username"
          autocomplete="username"
          class=":uno: border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-transparent vtext-1"
        >
      </label>

      <label class=":uno: flex flex-col gap-1 text-sm vtext-2">
        Password
        <input
          v-model="password"
          type="password"
          name="password"
          autocomplete="current-password"
          class=":uno: border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-transparent vtext-1"
        >
      </label>

      <div
        v-if="passkeySupported"
        class=":uno: text-sm vtext-2"
      >
        <DButton
          data-testid="passkey-signin"
          :disabled="passkeyBusy"
          @click="signInWithPasskey"
        >
          Sign in with a passkey
        </DButton>
      </div>

      <div>
        <DButton
          color="primary"
          type="submit"
          :disabled="busy"
        >
          Sign in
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

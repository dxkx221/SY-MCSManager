<script setup lang="ts">
import { t } from "@/lang/i18n";
import {
  getDockerProxy,
  previewDockerProxy,
  saveDockerProxy,
  type DockerProxyTarget
} from "@/services/apis/dockerProxy";
import { scrubBackendAddress } from "@/tools/validator";
import { message } from "ant-design-vue";
import { isAxiosError } from "axios";
import english from "@languages/en_US.json";
import chinese from "@languages/zh_CN.json";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = defineProps<{ target: DockerProxyTarget }>();

const protocols = ["http", "https", "socks4", "socks4a", "socks5", "socks5h"].map((value) => ({
  label: value.toUpperCase(),
  value
}));
const methods = ["GET", "POST"].map((value) => ({ label: value, value }));

const form = ref<Required<IGlobalDockerProxyPublicConfig>>();
const password = ref("");
const apiUrl = ref("");
const apiParams = ref("");
const clearPassword = ref(false);
const clearApiUrl = ref(false);
const clearApiParams = ref(false);
const loading = ref(false);
const saving = ref(false);
const previewing = ref(false);
const paths = ref<string[]>([]);
const loadError = ref("");
const saveError = ref("");
const previewMessage = ref("");
const controller = new AbortController();

const pathOptions = computed(() => paths.value.map((path) => ({ value: path, label: path })));
const knownApiErrors = [
  "TXT_CODE_DOCKER_PROXY_API_ORIGIN_NOT_ALLOWED",
  "TXT_CODE_DOCKER_PROXY_API_REQUEST_FAILED"
] as const;

function responseErrorDetail(error: unknown) {
  if (isAxiosError<{ data?: unknown }>(error)) return error.response?.data?.data;
  if (error instanceof Error) return error.message;
}

function safeApiError(error: unknown) {
  const detail = responseErrorDetail(error);
  if (typeof detail !== "string") return;
  const key = knownApiErrors.find(
    (key) => detail === key || detail === english[key] || detail === chinese[key]
  );
  if (key) return t(key);
}

function setForm(config: IGlobalDockerProxyPublicConfig) {
  form.value = {
    enabled: config.enabled === true,
    source: config.source ?? "manual",
    protocol: config.protocol ?? "http",
    host: config.host ?? "",
    port: config.port ?? 0,
    authEnabled: config.authEnabled === true,
    username: config.username ?? "",
    noProxy: config.noProxy ?? "",
    apiMethod: config.apiMethod ?? "GET",
    apiFieldPath: config.apiFieldPath ?? "",
    hasPassword: config.hasPassword === true,
    hasApiUrl: config.hasApiUrl === true,
    hasApiParams: config.hasApiParams === true
  };
  password.value = "";
  apiUrl.value = "";
  apiParams.value = "";
  clearPassword.value = false;
  clearApiUrl.value = false;
  clearApiParams.value = false;
}

async function load() {
  loading.value = true;
  loadError.value = "";
  try {
    const config = await getDockerProxy(props.target, controller.signal);
    if (!config) throw new Error("Missing proxy configuration");
    if (!controller.signal.aborted) setForm(config);
  } catch (error) {
    if (controller.signal.aborted) return;
    // GET accepts only the target identifiers. Preserve the server's upgrade message.
    const detail = responseErrorDetail(error);
    loadError.value =
      typeof detail === "string"
        ? scrubBackendAddress(detail)
        : t("TXT_CODE_DOCKER_PROXY_UI_LOAD_ERROR");
  } finally {
    loading.value = false;
  }
}

function isHttpsUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      /^https:\/\//i.test(value) &&
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.hostname.includes(".") &&
      !url.hostname.endsWith(".") &&
      !url.hostname.startsWith("[") &&
      !/^\d+(?:\.\d+){3}$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

async function save() {
  if (!form.value || saving.value || previewing.value) return;
  saveError.value = "";
  const { hasPassword, hasApiUrl, hasApiParams, ...config } = form.value;
  config.host = config.host.trim();
  config.port = config.port || 0;
  config.apiFieldPath = config.apiFieldPath.trim();
  const url = apiUrl.value.trim();

  if (
    config.enabled &&
    config.source === "manual" &&
    (!config.host || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
  ) {
    saveError.value = t("TXT_CODE_DOCKER_PROXY_UI_MANUAL_REQUIRED");
    return;
  }
  if (
    (!clearApiUrl.value && url && !isHttpsUrl(url)) ||
    (config.enabled && config.source === "api" && (clearApiUrl.value || (!url && !hasApiUrl)))
  ) {
    saveError.value = t("TXT_CODE_DOCKER_PROXY_UI_HTTPS_REQUIRED");
    return;
  }

  const data: IGlobalInstanceDockerProxyConfig = config;
  if (clearPassword.value) data.password = "";
  else if (password.value) data.password = password.value;
  if (clearApiUrl.value) data.apiUrl = "";
  else if (url) data.apiUrl = url;
  if (clearApiParams.value) data.apiParams = "";
  else if (apiParams.value) data.apiParams = apiParams.value;

  saving.value = true;
  try {
    const saved = await saveDockerProxy(props.target, data);
    if (!saved) throw new Error("Missing saved proxy configuration");
    if (!controller.signal.aborted) {
      setForm(saved);
      message.success(t("TXT_CODE_a7907771"));
    }
  } catch (error) {
    // Do not report request errors that could carry a copy of the secret payload.
    if (!controller.signal.aborted) {
      saveError.value = safeApiError(error) ?? t("TXT_CODE_DOCKER_PROXY_UI_SAVE_ERROR");
    }
  } finally {
    saving.value = false;
  }
}

async function preview() {
  if (!form.value || saving.value || previewing.value) return;
  const url = apiUrl.value.trim();
  paths.value = [];
  if (!isHttpsUrl(url) || clearApiUrl.value) {
    previewMessage.value = t("TXT_CODE_DOCKER_PROXY_UI_PREVIEW_URL_REQUIRED");
    return;
  }

  previewMessage.value = "";
  previewing.value = true;
  try {
    const result = await previewDockerProxy(
      props.target.daemonId,
      {
        apiUrl: url,
        apiMethod: form.value.apiMethod,
        apiParams: clearApiParams.value ? "" : apiParams.value
      },
      controller.signal
    );
    if (controller.signal.aborted) return;
    paths.value = result?.paths ?? [];
    if (!paths.value.length) previewMessage.value = t("TXT_CODE_DOCKER_PROXY_UI_PREVIEW_EMPTY");
  } catch (error) {
    if (!controller.signal.aborted)
      previewMessage.value = safeApiError(error) ?? t("TXT_CODE_DOCKER_PROXY_UI_PREVIEW_ERROR");
  } finally {
    previewing.value = false;
  }
}

watch([apiUrl, apiParams, clearApiUrl, clearApiParams, () => form.value?.apiMethod], () => {
  paths.value = [];
  previewMessage.value = "";
});
onMounted(load);
onBeforeUnmount(() => controller.abort());
</script>

<template>
  <a-spin v-if="loading" />
  <div v-else-if="loadError" class="docker-proxy-editor-error">
    <a-alert type="error" show-icon :message="loadError" />
    <a-button size="large" @click="load">{{ t("TXT_CODE_DOCKER_PROXY_UI_RETRY") }}</a-button>
  </div>

  <a-form
    v-else-if="form"
    :model="form"
    layout="vertical"
    autocomplete="off"
    :disabled="saving || previewing"
    @finish="save"
  >
    <a-divider />
    <a-form-item
      :label="t('TXT_CODE_DOCKER_PROXY_UI_ENABLED')"
      :extra="target.uuid ? t('TXT_CODE_DOCKER_PROXY_UI_INHERIT_HINT') : undefined"
      html-for="docker-proxy-enabled"
    >
      <a-switch id="docker-proxy-enabled" v-model:checked="form.enabled" />
    </a-form-item>

    <div class="docker-proxy-fields">
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_SOURCE')" html-for="docker-proxy-source">
        <a-select id="docker-proxy-source" v-model:value="form.source" size="large">
          <a-select-option value="manual">{{
            t("TXT_CODE_DOCKER_PROXY_UI_MANUAL")
          }}</a-select-option>
          <a-select-option value="api">{{ t("TXT_CODE_DOCKER_PROXY_UI_API") }}</a-select-option>
        </a-select>
      </a-form-item>
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_PROTOCOL')" html-for="docker-proxy-protocol">
        <a-select
          id="docker-proxy-protocol"
          v-model:value="form.protocol"
          :options="protocols"
          size="large"
        />
      </a-form-item>
    </div>

    <div v-if="form.source === 'manual'" class="docker-proxy-fields">
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_HOST')" html-for="docker-proxy-host">
        <a-input id="docker-proxy-host" v-model:value="form.host" :maxlength="253" size="large" />
      </a-form-item>
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_PORT')" html-for="docker-proxy-port">
        <a-input-number
          id="docker-proxy-port"
          :value="form.port || undefined"
          :min="1"
          :max="65535"
          :precision="0"
          size="large"
          class="docker-proxy-number"
          @update:value="form.port = Number($event) || 0"
        />
      </a-form-item>
    </div>

    <template v-else>
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_API_URL')" html-for="docker-proxy-api-url">
        <a-input-password
          id="docker-proxy-api-url"
          v-model:value="apiUrl"
          :disabled="clearApiUrl || saving || previewing"
          :placeholder="form.hasApiUrl ? t('TXT_CODE_DOCKER_PROXY_UI_KEEP_SAVED') : 'https://'"
          :maxlength="2048"
          autocomplete="new-password"
          size="large"
        />
        <a-checkbox v-if="form.hasApiUrl" v-model:checked="clearApiUrl" class="docker-proxy-clear">
          {{ t("TXT_CODE_DOCKER_PROXY_UI_CLEAR_URL") }}
        </a-checkbox>
      </a-form-item>

      <div class="docker-proxy-fields">
        <a-form-item
          :label="t('TXT_CODE_DOCKER_PROXY_UI_API_METHOD')"
          html-for="docker-proxy-api-method"
        >
          <a-select
            id="docker-proxy-api-method"
            v-model:value="form.apiMethod"
            :options="methods"
            size="large"
          />
        </a-form-item>
        <a-form-item
          :label="t('TXT_CODE_DOCKER_PROXY_UI_API_PARAMS')"
          html-for="docker-proxy-api-params"
        >
          <a-input-password
            id="docker-proxy-api-params"
            v-model:value="apiParams"
            :disabled="clearApiParams || saving || previewing"
            :placeholder="
              form.hasApiParams ? t('TXT_CODE_DOCKER_PROXY_UI_KEEP_SAVED') : 'key=value&other=value'
            "
            :maxlength="8192"
            autocomplete="new-password"
            size="large"
          />
          <a-checkbox
            v-if="form.hasApiParams"
            v-model:checked="clearApiParams"
            class="docker-proxy-clear"
          >
            {{ t("TXT_CODE_DOCKER_PROXY_UI_CLEAR_PARAMS") }}
          </a-checkbox>
        </a-form-item>
      </div>

      <a-form-item
        :label="t('TXT_CODE_DOCKER_PROXY_UI_API_FIELD')"
        :extra="t('TXT_CODE_DOCKER_PROXY_UI_API_FIELD_HINT')"
        html-for="docker-proxy-api-path"
      >
        <a-auto-complete
          id="docker-proxy-api-path"
          v-model:value="form.apiFieldPath"
          :options="pathOptions"
          :default-active-first-option="false"
          size="large"
        >
          <a-input placeholder="data[0].proxy" :maxlength="512" />
        </a-auto-complete>
      </a-form-item>

      <div class="docker-proxy-preview">
        <a-button
          size="large"
          :loading="previewing"
          :disabled="saving || clearApiUrl"
          @click="preview"
        >
          {{ t("TXT_CODE_DOCKER_PROXY_UI_PREVIEW") }}
        </a-button>
        <a-typography-paragraph type="secondary" aria-live="polite">
          {{
            previewMessage ||
            t(
              paths.length
                ? "TXT_CODE_DOCKER_PROXY_UI_PREVIEW_READY"
                : "TXT_CODE_DOCKER_PROXY_UI_PREVIEW_HINT"
            )
          }}
        </a-typography-paragraph>
      </div>
    </template>

    <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_AUTH')" html-for="docker-proxy-auth">
      <a-switch id="docker-proxy-auth" v-model:checked="form.authEnabled" />
    </a-form-item>
    <div v-if="form.authEnabled || form.hasPassword" class="docker-proxy-fields">
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_USERNAME')" html-for="docker-proxy-username">
        <a-input
          id="docker-proxy-username"
          v-model:value="form.username"
          :maxlength="256"
          size="large"
        />
      </a-form-item>
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_PASSWORD')" html-for="docker-proxy-password">
        <a-input-password
          id="docker-proxy-password"
          v-model:value="password"
          :disabled="clearPassword || saving || previewing"
          :placeholder="form.hasPassword ? t('TXT_CODE_DOCKER_PROXY_UI_KEEP_SAVED') : undefined"
          :maxlength="1024"
          autocomplete="new-password"
          size="large"
        />
        <a-checkbox
          v-if="form.hasPassword"
          v-model:checked="clearPassword"
          class="docker-proxy-clear"
        >
          {{ t("TXT_CODE_DOCKER_PROXY_UI_CLEAR_PASSWORD") }}
        </a-checkbox>
      </a-form-item>
    </div>

    <a-form-item
      label="NO_PROXY"
      :extra="t('TXT_CODE_DOCKER_PROXY_UI_NO_PROXY_HINT')"
      html-for="docker-proxy-no-proxy"
    >
      <a-input
        id="docker-proxy-no-proxy"
        v-model:value="form.noProxy"
        :maxlength="4096"
        size="large"
      />
    </a-form-item>

    <a-alert
      v-if="saveError"
      class="docker-proxy-save-error"
      type="error"
      show-icon
      :message="saveError"
    />
    <a-button
      type="primary"
      html-type="submit"
      size="large"
      :loading="saving"
      :disabled="previewing"
    >
      {{ t("TXT_CODE_abfe9512") }}
    </a-button>
  </a-form>
</template>

<style scoped lang="scss">
.docker-proxy-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
  column-gap: 16px;
}

.docker-proxy-number {
  width: 100%;
}

.docker-proxy-clear {
  margin-top: 8px;
}

.docker-proxy-preview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-bottom: 24px;
}

.docker-proxy-preview :deep(.ant-typography) {
  margin: 0;
}

.docker-proxy-save-error {
  margin-bottom: 12px;
}

.docker-proxy-editor-error {
  display: grid;
  justify-items: start;
  gap: 12px;
}

.ant-btn {
  min-height: 44px;
  max-width: 100%;
  height: auto;
  white-space: normal;
}
</style>

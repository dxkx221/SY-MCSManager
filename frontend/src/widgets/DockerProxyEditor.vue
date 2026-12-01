<script setup lang="ts">
import { t } from "@/lang/i18n";
import { previewDockerProxy, type DockerProxyTarget } from "@/services/apis/dockerProxy";
import { isAxiosError } from "axios";
import english from "@languages/en_US.json";
import chinese from "@languages/zh_CN.json";
import { computed, onBeforeUnmount, ref, watch } from "vue";

type SaveKind = "connection" | "auth";
const props = defineProps<{
  previewNode?: { label: string; target: DockerProxyTarget };
  targetCount: number;
  disabled: boolean;
  previewing: boolean;
}>();
const emit = defineEmits<{
  save: [kind: SaveKind, patch: IGlobalInstanceDockerProxyConfig];
  "update:previewing": [value: boolean];
}>();

const protocols = ["http", "https", "socks4", "socks4a", "socks5", "socks5h"].map((value) => ({
  label: value.toUpperCase(),
  value
}));
const methods = ["GET", "POST"].map((value) => ({ label: value, value }));
const templates = computed(() => [
  { value: "tunnel-manual", label: t("TXT_CODE_DOCKER_PROXY_UI_TEMPLATE_MANUAL") },
  { value: "longterm-api", label: t("TXT_CODE_DOCKER_PROXY_UI_TEMPLATE_API") }
]);

const form = ref<Required<IGlobalDockerProxyPublicConfig>>({
  enabled: false,
  source: "manual",
  protocol: "http",
  host: "",
  port: 0,
  authEnabled: false,
  username: "",
  noProxy: "",
  apiMethod: "GET",
  apiFieldPath: "",
  hasPassword: false,
  hasApiUrl: false,
  hasApiParams: false
});
const password = ref("");
const apiUrl = ref("");
const apiParams = ref("");
const clearPassword = ref(false);
const clearApiUrl = ref(false);
const clearApiParams = ref(false);
const paths = ref<string[]>([]);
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

function clearSecrets(kind: SaveKind) {
  if (kind === "auth") {
    if (clearPassword.value || password.value) form.value.hasPassword = !clearPassword.value;
    password.value = "";
    clearPassword.value = false;
  } else {
    if (form.value.source !== "api") return;
    if (clearApiUrl.value || apiUrl.value) form.value.hasApiUrl = !clearApiUrl.value;
    if (clearApiParams.value || apiParams.value) form.value.hasApiParams = !clearApiParams.value;
    apiUrl.value = "";
    apiParams.value = "";
    clearApiUrl.value = false;
    clearApiParams.value = false;
  }
}

function load(config: IGlobalDockerProxyPublicConfig) {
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
  saveError.value = "";
  paths.value = [];
  previewMessage.value = "";
}

function applyTemplate(template: unknown) {
  if (template === "tunnel-manual") {
    Object.assign(form.value, {
      source: "manual",
      protocol: "http",
      port: 25285,
      authEnabled: true
    });
  } else if (template === "longterm-api") {
    Object.assign(form.value, {
      source: "api",
      protocol: "http",
      apiMethod: "GET",
      apiFieldPath: ""
    });
    apiUrl.value = "https://longterm.proxy.qg.net/query";
    clearApiUrl.value = false;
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

function submit(kind: SaveKind) {
  if (props.disabled || props.previewing || !props.targetCount) return;
  saveError.value = "";
  if (kind === "auth") {
    emit("save", kind, {
      authEnabled: form.value.authEnabled,
      username: form.value.username,
      password: clearPassword.value ? "" : password.value || undefined
    });
    return;
  }

  const { enabled, source, protocol, port, noProxy, apiMethod } = form.value;
  const host = form.value.host.trim();
  const url = apiUrl.value.trim();
  if (
    enabled &&
    source === "manual" &&
    (!host || !Number.isInteger(port) || port < 1 || port > 65535)
  ) {
    saveError.value = t("TXT_CODE_DOCKER_PROXY_UI_MANUAL_REQUIRED");
    return;
  }
  if (source === "api" && !clearApiUrl.value && url && !isHttpsUrl(url)) {
    saveError.value = t("TXT_CODE_DOCKER_PROXY_UI_HTTPS_REQUIRED");
    return;
  }
  emit("save", kind, {
    enabled,
    source,
    protocol,
    host,
    port,
    noProxy,
    ...(source === "api"
      ? {
          apiMethod,
          apiFieldPath: form.value.apiFieldPath.trim(),
          ...(clearApiUrl.value ? { apiUrl: "" } : url ? { apiUrl: url } : {}),
          ...(clearApiParams.value
            ? { apiParams: "" }
            : apiParams.value
              ? { apiParams: apiParams.value }
              : {})
        }
      : {})
  });
}

async function preview() {
  if (!props.previewNode || props.disabled || props.previewing) return;
  const url = apiUrl.value.trim();
  paths.value = [];
  if (!isHttpsUrl(url) || clearApiUrl.value) {
    previewMessage.value = t("TXT_CODE_DOCKER_PROXY_UI_PREVIEW_URL_REQUIRED");
    return;
  }

  previewMessage.value = "";
  emit("update:previewing", true);
  try {
    const result = await previewDockerProxy(
      props.previewNode.target.daemonId,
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
    emit("update:previewing", false);
  }
}

watch(
  [
    apiUrl,
    apiParams,
    clearApiUrl,
    clearApiParams,
    () => form.value.apiMethod,
    () => props.previewNode
  ],
  () => {
    paths.value = [];
    previewMessage.value = "";
  }
);
onBeforeUnmount(() => controller.abort());
defineExpose({ load, clearSecrets, submit, saveError });
</script>

<template>
  <a-form :model="form" layout="vertical" autocomplete="off" :disabled="disabled || previewing">
    <a-form-item
      :label="t('TXT_CODE_DOCKER_PROXY_UI_TEMPLATE')"
      :extra="t('TXT_CODE_DOCKER_PROXY_UI_TEMPLATE_HINT')"
      html-for="docker-proxy-template"
    >
      <a-select
        id="docker-proxy-template"
        :placeholder="t('TXT_CODE_DOCKER_PROXY_UI_TEMPLATE_CUSTOM')"
        :options="templates"
        size="large"
        @select="applyTemplate"
      />
    </a-form-item>
    <a-form-item
      :label="t('TXT_CODE_DOCKER_PROXY_UI_ENABLED')"
      :extra="t('TXT_CODE_DOCKER_PROXY_UI_INHERIT_HINT')"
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
          :disabled="clearApiUrl || disabled || previewing"
          :placeholder="form.hasApiUrl ? t('TXT_CODE_DOCKER_PROXY_UI_KEEP_SAVED') : 'https://'"
          :maxlength="2048"
          autocomplete="new-password"
          :visibility-toggle="false"
          size="large"
        />
        <a-checkbox v-model:checked="clearApiUrl" class="docker-proxy-clear">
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
            :disabled="clearApiParams || disabled || previewing"
            :placeholder="
              form.hasApiParams ? t('TXT_CODE_DOCKER_PROXY_UI_KEEP_SAVED') : 'key=value&other=value'
            "
            :maxlength="8192"
            autocomplete="new-password"
            :visibility-toggle="false"
            size="large"
          />
          <a-checkbox v-model:checked="clearApiParams" class="docker-proxy-clear">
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
        <a-typography-text type="secondary" class="docker-proxy-preview-target">
          {{
            previewNode
              ? t("TXT_CODE_DOCKER_PROXY_UI_PREVIEW_NODE", { node: previewNode.label })
              : t("TXT_CODE_DOCKER_PROXY_UI_PREVIEW_SELECT")
          }}
        </a-typography-text>
        <a-button
          size="large"
          :loading="previewing"
          :disabled="disabled || clearApiUrl || !previewNode"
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
    <div
      v-if="form.authEnabled || form.hasPassword || !!password || clearPassword"
      class="docker-proxy-fields"
    >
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
          :disabled="clearPassword || disabled || previewing"
          :placeholder="form.hasPassword ? t('TXT_CODE_DOCKER_PROXY_UI_KEEP_SAVED') : undefined"
          :maxlength="1024"
          autocomplete="new-password"
          :visibility-toggle="false"
          size="large"
        />
        <a-checkbox v-model:checked="clearPassword" class="docker-proxy-clear">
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

.docker-proxy-preview-target {
  flex-basis: 100%;
}

.ant-btn {
  min-height: 44px;
  max-width: 100%;
  height: auto;
  white-space: normal;
}
</style>

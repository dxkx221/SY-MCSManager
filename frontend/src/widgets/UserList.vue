<script setup lang="ts">
import { ref, computed, onMounted, h } from "vue";
import { t } from "@/lang/i18n";
import { message, Modal, type FormInstance } from "ant-design-vue";
import { DownOutlined, UserOutlined, SearchOutlined } from "@ant-design/icons-vue";
import type { Rule } from "ant-design-vue/es/form";
import { throttle } from "lodash";
import CardPanel from "@/components/CardPanel.vue";
import BetweenMenus from "@/components/BetweenMenus.vue";
import { useScreen } from "../hooks/useScreen";
import { arrayFilter } from "../tools/array";
import { useAppRouters } from "@/hooks/useAppRouters";
import { useAppStateStore } from "@/stores/useAppStateStore";
import {
  getUserInfo,
  deleteUser as deleteUserApi,
  addUser as addUserApi,
  editUserInfo,
  ssoUnbind as ssoUnbindApi,
  exportUserAccounts,
  previewUserImport,
  importUserAccounts,
  type UserImportPreview
} from "@/services/apis";
import type { LayoutCard } from "@/types/index";
import type { BaseUserInfo, EditUserInfo } from "@/types/user";
import _ from "lodash";
import type { AntColumnsType, AntTableCell } from "../types/ant";
import type { Key } from "ant-design-vue/es/_util/type";
import { PASSWORD_REGEX } from "../tools/validator";
import { PERMISSION_MAP } from "@/config/const";
import { reportErrorMsg } from "@/tools/validator";

defineProps<{
  card: LayoutCard;
}>();

interface dataType {
  total: number;
  pageSize: number;
  page: number;
  maxPage: number;
  data: BaseUserInfo[];
}

const { execute, isLoading: getUserInfoLoading } = getUserInfo();
const { toPage } = useAppRouters();
const { isPhone } = useScreen();
const { state: appState } = useAppStateStore();

const operationForm = ref({
  name: "",
  currentPage: 1,
  pageSize: 20
});

const columns = computed(() => {
  return arrayFilter<AntColumnsType>([
    {
      align: "center",
      title: "UUID",
      dataIndex: "uuid",
      key: "uuid",
      condition: () => !isPhone.value
    },
    {
      align: "center",
      title: t("TXT_CODE_eb9fcdad"),
      dataIndex: "userName",
      key: "userName",
      minWidth: 200
    },
    {
      align: "center",
      title: t("TXT_CODE_511aea70"),
      dataIndex: "permission",
      key: "permission",
      minWidth: 200,
      customRender: (e: { text: "1" | "10" | "-1" }) => {
        return PERMISSION_MAP[e.text] || e.text;
      }
    },
    {
      align: "center",
      title: t("TXT_CODE_d7ee9ba"),
      dataIndex: "loginTime",
      key: "loginTime",
      minWidth: 200,
      condition: () => !isPhone.value
    },
    {
      align: "center",
      title: t("TXT_CODE_c5c56801"),
      dataIndex: "registerTime",
      key: "registerTime",
      minWidth: 200,
      condition: () => !isPhone.value
    },
    {
      align: "center",
      title: t("TXT_CODE_SSO_BOUND_STATUS"),
      dataIndex: "ssoBound",
      key: "ssoBound",
      minWidth: 100,
      condition: () => !isPhone.value && appState.settings.ssoEnabled
    },
    {
      align: "center",
      title: t("TXT_CODE_fe731dfc"),
      key: "action",
      minWidth: 200
    }
  ]);
});

const total = ref(0);
const data = ref<dataType>();
const dataSource = computed(() => data?.value?.data);
const selectedUsers = ref<string[]>([]);
const currentRole = ref("");
const importDialogOpen = ref(false);
const importBusy = ref(false);
const importArchive = ref<any>();
const importPreview = ref<UserImportPreview>();
const importFileInput = ref<HTMLInputElement>();

const handleExportAccounts = () => {
  Modal.confirm({
    title: "导出账号数据",
    content: "导出文件包含密码摘要和实例配置，请妥善保管。不会导出 API 密钥、双重验证密钥、SSO 绑定或实例运行目录中的文件。",
    okText: "导出",
    onOk: async () => {
      try {
        const { execute } = exportUserAccounts();
        const result = await execute();
        const archive = result.value;
        if (!archive) throw new Error("导出数据为空");
        const blob = new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `mcsm-accounts-${new Date().toISOString().slice(0, 10)}.json`;
        link.click();
        URL.revokeObjectURL(url);
        message.success("账号数据已导出");
      } catch (error: any) {
        reportErrorMsg(error.message);
      }
    }
  });
};

const handleImportFile = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const archive = JSON.parse(await file.text());
    const { execute } = previewUserImport();
    const result = await execute({ data: archive });
    if (!result.value) throw new Error("无法读取导入预览");
    importArchive.value = archive;
    importPreview.value = result.value;
    importDialogOpen.value = true;
  } catch (error: any) {
    reportErrorMsg(error.message || "导入文件无效");
  }
};

const handleImportAccounts = async () => {
  if (!importArchive.value || !importPreview.value) return;
  importBusy.value = true;
  try {
    const selectedInstances = importPreview.value.users.flatMap((user) => user.instances)
      .filter((item) => item.selected).map((item) => item.key);
    const { execute } = importUserAccounts();
    const result = await execute({ data: { archive: importArchive.value, selectedInstances } });
    const summary = result.value;
    if (!summary) throw new Error("导入结果为空");
    message.success(`导入 ${summary.imported} 个账号，关联 ${summary.linkedInstances} 个实例，新建实例 ${summary.createdInstances} 个`);
    if (summary.skippedUsers.length || summary.skippedInstances.length || summary.instanceIdMappings.length) {
      Modal.info({
        title: summary.skippedUsers.length || summary.skippedInstances.length ? "导入结果详情" : "实例 UUID 已更新",
        width: 640,
        content: () => h("div", [
          ...(summary.skippedUsers.length ? [h("p", `用户名已存在，已跳过：${summary.skippedUsers.join("、")}`)] : []),
          ...(summary.skippedInstances.length ? [h("p", `实例未关联：${summary.skippedInstances.join("；")}`)] : []),
          ...(summary.instanceIdMappings.length ? [
            h("p", "目标节点上原实例不存在，已通过节点现有接口新建实例并关联新 UUID："),
            ...summary.instanceIdMappings.map((item) => h("p", `${item.userName} / ${item.nickname || item.daemonId}: ${item.sourceInstanceUuid} → ${item.targetInstanceUuid}`))
          ] : [])
        ])
      });
    }
    importDialogOpen.value = false;
    importArchive.value = undefined;
    importPreview.value = undefined;
    await fetchData();
  } catch (error: any) {
    reportErrorMsg(error.message);
  } finally {
    importBusy.value = false;
  }
};

const handleToUserResources = (user: BaseUserInfo) => {
  toPage({
    path: "/users/resources",
    query: {
      uuid: user.uuid
    }
  });
};

const handleTableChange = (e: { current: number; pageSize: number }) => {
  operationForm.value.currentPage = e.current;
  operationForm.value.pageSize = e.pageSize;
  fetchData();
};

const fetchData = async () => {
  if (operationForm.value.currentPage < 1) {
    operationForm.value.currentPage = 1;
  }
  data.value?.pageSize && (data.value.pageSize = 0);
  const res = await execute({
    params: {
      userName: operationForm.value.name,
      page: operationForm.value.currentPage,
      page_size: operationForm.value.pageSize,
      role: currentRole.value
    }
  });
  data.value = res.value;
  total.value = res.value?.total ?? 0;
};

const reload = throttle(() => {
  fetchData();
}, 600);

const deleteUser = async (userList: string[]) => {
  try {
    const { execute } = deleteUserApi();
    await execute({
      data: userList
    });
    message.success(t("TXT_CODE_28190dbc"));
    await fetchData();
  } catch (error: any) {
    reportErrorMsg(error.message);
  }
};

const handleDeleteUser = async (user: BaseUserInfo) => {
  await deleteUser([user.uuid]);
};

const handleBatchDelete = async () => {
  if (selectedUsers.value.length === 0) {
    return message.warn(t("TXT_CODE_d78ad17a"));
  }
  await deleteUser(selectedUsers.value);
};

const handleSsoUnbind = async (user: BaseUserInfo) => {
  try {
    const { execute } = ssoUnbindApi();
    await execute({ data: { uuid: user.uuid } });
    message.success(t("TXT_CODE_SSO_UNBIND_SUCCESS"));
    await fetchData();
  } catch (error: any) {
    reportErrorMsg(error.message);
  }
};

const showSsoUnbindConfirm = (user: BaseUserInfo) => {
  Modal.confirm({
    title: t("TXT_CODE_SSO_UNBIND_CONFIRM", { userName: user.userName } as any),
    okType: "danger",
    onOk: () => handleSsoUnbind(user),
    maskClosable: true
  });
};

const showDeleteConfirm = (user: BaseUserInfo) => {
  Modal.confirm({
    title: () => t("TXT_CODE_e99ab99a", { userName: user.userName } as any),
    okType: "danger",
    onOk: () => handleDeleteUser(user),
    maskClosable: true
  });
};

const isAddMode = ref(true);
const userDialog = ref({
  status: false,
  title: t("TXT_CODE_e83ffa03"),
  confirmBtnLoading: false,
  show: () => {
    userDialog.value.status = true;
  },
  resolve: async () => {
    try {
      await formRef.value?.validateFields();
    } catch (err) {
      return;
    }
    try {
      userDialog.value.confirmBtnLoading = true;
      if (isAddMode.value) {
        await addUserApi().execute({
          data: {
            username: formData.value.userName,
            password: formData.value.passWord!,
            permission: formData.value.permission
          }
        });
        message.success(t("TXT_CODE_c855fc29"));
      } else {
        await editUserInfo().execute({
          data: {
            config: formData.value,
            uuid: formData.value.uuid
          }
        });
        message.success(t("TXT_CODE_27efac3b"));
      }
      userDialog.value.status = false;
      formData.value = _.cloneDeep(formDataOrigin);
    } catch (error: any) {
      return reportErrorMsg(error.message);
    } finally {
      fetchData();
      userDialog.value.confirmBtnLoading = false;
    }
  }
});

const formDataOrigin: EditUserInfo = {
  uuid: "",
  userName: "",
  passWord: "",
  loginTime: "",
  registerTime: "",
  instances: [],
  permission: 1,
  apiKey: "",
  isInit: false,
  secret: "",
  open2FA: false,
  ssoSub: "",
  ssoBound: false
};

const formRef = ref<FormInstance>();
const formData = ref<EditUserInfo>(_.cloneDeep(formDataOrigin));
const baseRules: Record<string, Rule[]> = {
  userName: [
    { required: true, message: t("TXT_CODE_2695488c") },
    { min: 3, max: 20, message: t("TXT_CODE_3f477ec"), trigger: "blur" }
  ],
  permission: [{ required: true, message: t("TXT_CODE_3bb646e4") }]
};
const addUserRules: Record<string, Rule[]> = {
  ...baseRules,
  passWord: [
    {
      min: 9,
      max: 36,
      validator: async (_rule: Rule, value: string) => {
        if (!PASSWORD_REGEX.test(value)) throw new Error(t("TXT_CODE_6032f5a3"));
      },
      trigger: "blur"
    }
  ]
};
const editUserRules: Record<string, Rule[]> = {
  ...baseRules,
  passWord: [
    {
      required: false
    },
    {
      min: 9,
      max: 36,
      validator: async (_rule: Rule, value: string) => {
        if (value && !PASSWORD_REGEX.test(value)) throw new Error(t("TXT_CODE_6032f5a3"));
      },
      trigger: "blur"
    }
  ]
};

// Add user
const handleAddUser = async () => {
  userDialog.value.title = t("TXT_CODE_e83ffa03");
  formData.value = _.cloneDeep(formDataOrigin);
  isAddMode.value = true;
  userDialog.value.show();
};

// Edit user
const handleEditUser = (user: BaseUserInfo) => {
  userDialog.value.title = t("TXT_CODE_79f9a172");
  formData.value = _.cloneDeep(user);
  isAddMode.value = false;
  userDialog.value.show();
};

const search = throttle(async () => {
  operationForm.value.currentPage = 1;
  await fetchData();
}, 600);

onMounted(async () => {
  fetchData();
});
</script>

<template>
  <a-modal
    v-model:open="importDialogOpen"
    centered
    width="760px"
    title="导入账号数据"
    :confirm-loading="importBusy"
    ok-text="开始导入"
    cancel-text="取消"
    @ok="handleImportAccounts"
  >
    <a-alert
      type="warning"
      show-icon
      message="同名账号会跳过，不会覆盖当前账号。可用节点上缺失的实例会按导出配置新建并分配新 UUID；节点不可用或配置缺失时跳过。实例文件不会迁移。"
    />
    <div v-for="user in importPreview?.users || []" :key="user.userName" class="import-user">
      <a-typography-text strong>{{ user.userName }}</a-typography-text>
      <a-tag v-if="user.exists" color="orange">用户名已存在，将跳过</a-tag>
      <template v-if="user.instances.length">
        <div v-for="instance in user.instances" :key="instance.key" class="import-instance">
          <a-checkbox
            v-model:checked="instance.selected"
            :disabled="user.exists || !instance.nodeAvailable || (!instance.instanceExists && !instance.configAvailable)"
          >
            {{ instance.nickname || instance.instanceUuid }}
            <span class="import-instance-meta">({{ instance.daemonId }} / {{ instance.instanceUuid }})</span>
          </a-checkbox>
          <a-tag v-if="!instance.nodeAvailable" color="red">节点不可用，跳过</a-tag>
          <a-tag v-else-if="instance.instanceExists" color="green">实例已存在，直接关联</a-tag>
          <a-tag v-else-if="instance.configAvailable" color="blue">将按导出配置新建（新 UUID）</a-tag>
          <a-tag v-else color="orange">无实例配置，跳过</a-tag>
        </div>
      </template>
      <a-empty v-else :image="false" description="没有关联实例" />
    </div>
  </a-modal>

  <input ref="importFileInput" type="file" accept="application/json,.json" hidden @change="handleImportFile" />
  <a-modal
    v-model:open="userDialog.status"
    centered
    :destroy-on-close="true"
    :title="userDialog.title"
    :confirm-loading="userDialog.confirmBtnLoading"
    @ok="userDialog.resolve()"
  >
    <a-form
      ref="formRef"
      :rules="isAddMode ? addUserRules : editUserRules"
      :model="formData"
      layout="vertical"
    >
      <a-form-item required name="permission" :label="t('TXT_CODE_511aea70')">
        <a-typography-paragraph>
          <a-typography-text type="secondary">
            {{ t("TXT_CODE_21b8b71a") }}
          </a-typography-text>
        </a-typography-paragraph>
        <a-select v-model:value="formData.permission">
          <a-select-option v-for="(item, key, i) in PERMISSION_MAP" :key="i" :value="Number(key)">
            {{ item }}
          </a-select-option>
        </a-select>
      </a-form-item>

      <a-form-item required name="userName" :label="t('TXT_CODE_eb9fcdad')">
        <a-typography-paragraph>
          <a-typography-text type="secondary">
            {{ t("TXT_CODE_1987587b") }}
          </a-typography-text>
        </a-typography-paragraph>
        <a-input v-model:value="formData.userName" :placeholder="t('TXT_CODE_4ea93630')" />
      </a-form-item>

      <a-form-item :required="isAddMode" name="passWord" :label="t('TXT_CODE_551b0348')">
        <a-typography-paragraph>
          <a-typography-text type="secondary">
            {{ !isAddMode ? t("TXT_CODE_af1f921d") : t("TXT_CODE_1f2062c7") }}
          </a-typography-text>
        </a-typography-paragraph>
        <a-input v-model:value="formData.passWord" :placeholder="t('TXT_CODE_4ea93630')" />
      </a-form-item>

      <a-form-item v-if="!isAddMode" label="APIKEY">
        <a-typography-paragraph v-if="!formData.apiKey">
          {{ t("TXT_CODE_6c274bdc") }}
        </a-typography-paragraph>
        <a-input v-else v-model:value="formData.apiKey" :readonly="true" />
      </a-form-item>

      <a-form-item v-if="isAddMode" required :label="t('TXT_CODE_ef0ce2e')">
        <a-typography-paragraph>
          <a-typography-text type="secondary">
            {{ t("TXT_CODE_9e9d3767") }}
            <br />
            <a href="https://docs.mcsmanager.com/" target="_blank">
              {{ t("TXT_CODE_b01f8383") }}
            </a>
          </a-typography-text>
        </a-typography-paragraph>
      </a-form-item>
    </a-form>
  </a-modal>

  <div style="height: 100%" class="container">
    <a-row :gutter="[24, 24]" style="height: 100%">
      <a-col :span="24">
        <BetweenMenus>
          <template v-if="!isPhone" #left>
            <a-typography-title class="mb-0" :level="4">
              <UserOutlined />
              {{ card.title }} ({{ total }})
            </a-typography-title>
          </template>
          <template #right>
            <a-button type="default" :loading="getUserInfoLoading" @click="reload">
              {{ t("TXT_CODE_b76d94e0") }}
            </a-button>
            <a-dropdown>
              <template #overlay>
                <a-menu>
                  <a-menu-item key="export" @click="handleExportAccounts">
                    导出账号数据
                  </a-menu-item>
                  <a-menu-item key="import" @click="importFileInput?.click()">
                    导入账号数据
                  </a-menu-item>
                  <a-menu-item key="1" @click="handleAddUser">
                    {{ t("TXT_CODE_e83ffa03") }}
                  </a-menu-item>
                  <a-menu-item key="2" @click="handleBatchDelete()">
                    {{ t("TXT_CODE_ecbd7449") }}
                  </a-menu-item>
                </a-menu>
              </template>
              <a-button type="primary">
                {{ t("TXT_CODE_f7084f84") }}
                <DownOutlined />
              </a-button>
            </a-dropdown>
          </template>
          <template #center>
            <div class="search-input">
              <a-input-group compact>
                <a-select v-model:value="currentRole" style="width: 100px" @change="search()">
                  <a-select-option value="">
                    {{ t("TXT_CODE_c48f6f64") }}
                  </a-select-option>
                  <a-select-option v-for="(p, i) in PERMISSION_MAP" :key="i" :value="i">
                    {{ p }}
                  </a-select-option>
                </a-select>
                <a-input
                  v-model:value.trim.lazy="operationForm.name"
                  :placeholder="t('TXT_CODE_2471b9c')"
                  allow-clear
                  style="width: calc(100% - 100px)"
                  @change="search()"
                >
                  <template #suffix>
                    <search-outlined />
                  </template>
                </a-input>
              </a-input-group>
            </div>
          </template>
        </BetweenMenus>
      </a-col>
      <a-col :span="24">
        <CardPanel style="height: 100%">
          <template #body>
            <a-spin :spinning="data && data.pageSize == 0">
              <a-table
                :row-selection="{
                  selectedRowKeys: selectedUsers,
                  onChange: (selectedRowKeys: Key[]) => {
                    selectedUsers = selectedRowKeys as string[];
                  }
                }"
                :data-source="dataSource"
                :columns="columns"
                :preserve-selected-row-keys="true"
                :row-key="(record: BaseUserInfo) => record.uuid"
                :pagination="{
                  current: operationForm.currentPage,
                  pageSize: operationForm.pageSize,
                  hideOnSinglePage: false,
                  total: total,
                  showSizeChanger: true
                }"
                @change="
                  handleTableChange({
                    current: $event.current || 0,
                    pageSize: $event.pageSize || 0
                  })
                "
              >
                <template #bodyCell="{ column, record }: AntTableCell">
                  <template v-if="column.key === 'ssoBound'">
                    <a-tag v-if="record.ssoBound" color="green">
                      {{ t("TXT_CODE_SSO_BOUND_YES") }}
                    </a-tag>
                    <a-tag v-else>
                      {{ t("TXT_CODE_SSO_BOUND_NO") }}
                    </a-tag>
                  </template>
                  <template v-if="column.key === 'action'">
                    <a-dropdown>
                      <template #overlay>
                        <a-menu>
                          <a-menu-item key="1" @click="handleEditUser(record)">
                            {{ t("TXT_CODE_236f70aa") }}
                          </a-menu-item>
                          <a-menu-item key="2" @click="handleToUserResources(record)">
                            {{ t("TXT_CODE_4d934e3a") }}
                          </a-menu-item>
                          <a-menu-item
                            v-if="appState.settings.ssoEnabled && record.ssoBound"
                            key="sso_unbind"
                            @click="showSsoUnbindConfirm(record)"
                          >
                            {{ t("TXT_CODE_SSO_UNBIND") }}
                          </a-menu-item>
                          <a-menu-item key="3" @click="showDeleteConfirm(record)">
                            {{ t("TXT_CODE_ecbd7449") }}
                          </a-menu-item>
                        </a-menu>
                      </template>
                      <a-button size="large">
                        {{ t("TXT_CODE_fe731dfc") }}
                        <DownOutlined />
                      </a-button>
                    </a-dropdown>
                  </template>
                </template>
              </a-table>
            </a-spin>
          </template>
        </CardPanel>
      </a-col>
    </a-row>
  </div>
</template>

<style lang="scss" scoped>
.search-input {
  transition: all 0.4s;
  text-align: center;
  width: 80%;

  &:hover {
    width: 100%;
  }

  @media (max-width: 992px) {
    width: 100% !important;
  }
}

.import-user {
  padding: 14px 0;
  border-bottom: 1px solid var(--ant-color-border-secondary, #f0f0f0);
}

.import-instance {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 0 0 18px;
}

.import-instance-meta {
  color: #888;
  font-size: 12px;
}
</style>

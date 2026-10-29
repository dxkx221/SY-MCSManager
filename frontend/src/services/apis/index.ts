import { useDefineApi } from "@/stores/useDefineApi";
import type { InstanceDetail, NodeStatus, PanelStatus, Settings } from "@/types";
import type { BaseUserInfo, EditUserInfo, LoginUserInfo, UserInstance } from "@/types/user";

export const panelInstall = useDefineApi<
  {
    data: {
      username: string;
      password: string;
    };
  },
  any
>({
  url: "/api/auth/install",
  method: "POST"
});

export const updateSettings = useDefineApi<
  {
    data: {
      language: string;
    };
  },
  any
>({
  url: "/api/overview/install",
  method: "PUT"
});

export const panelStatus = useDefineApi<any, PanelStatus>({
  url: "/api/auth/status",
  method: "GET"
});

export const loginUser = useDefineApi<
  | {
      // Post
      data: {
        username: string;
        password: string;
      };
    }
  | undefined,
  // Response
  string
>({
  url: "/api/auth/login",
  method: "POST"
});

export const loginPageInfo = useDefineApi<
  any,
  {
    loginInfo: string;
    brandName?: string;
  }
>({
  url: "/api/auth/login_info",
  method: "GET"
});

export const logoutUser = useDefineApi<any, any>({
  url: "/api/auth/logout",
  method: "GET"
});

export const userInfoApi = useDefineApi<any, LoginUserInfo>({
  url: "/api/auth/"
});

export const userInfoApiAdvanced = useDefineApi<
  {
    params: {
      uuid: string;
      advanced: boolean;
    };
  },
  BaseUserInfo
>({
  url: "/api/auth/"
});

export const remoteNodeList = useDefineApi<any, NodeStatus[]>({
  url: "/api/service/remote_services_list"
});

export const remoteInstances = useDefineApi<
  {
    params: {
      daemonId: string;
      page: number;
      page_size: number;
      instance_name?: string;
      status?: string;
      tag?: string;
    };
  },
  {
    maxPage: 1;
    page: 1;
    pageSize: 10;
    data: InstanceDetail[];
    allTags: string[];
  }
>({
  url: "/api/service/remote_service_instances"
});

export const remoteInstancesGlobal = useDefineApi<
  {
    params: {
      page: number;
      page_size: number;
      instance_name?: string;
      status?: string;
    };
  },
  Record<string, { instances: InstanceDetail[]; maxPage: number; page: number; error?: string }>
>({
  url: "/api/service/remote_services_instances_global"
});

export const settingInfo = useDefineApi<any, Settings>({
  url: "/api/overview/setting"
});

export const setSettingInfo = useDefineApi<
  | {
      data: Partial<Settings>;
    }
  | undefined,
  string
>({
  url: "/api/overview/setting",
  method: "PUT"
});

export const terminalMarqueeInfo = useDefineApi<any, { terminalMarqueeText: string }>({
  url: "/api/overview/terminal-marquee"
});

export const setTerminalMarqueeInfo = useDefineApi<
  { data: { terminalMarqueeText: string } },
  { terminalMarqueeText: string }
>({
  url: "/api/overview/terminal-marquee",
  method: "PUT"
});

export const getUserInfo = useDefineApi<
  {
    params: {
      userName: string;
      page: number;
      page_size: number;
      role: string;
    };
  },
  { total: number; pageSize: number; page: number; maxPage: number; data: BaseUserInfo[] }
>({
  url: "/api/auth/search",
  method: "GET"
});

export const exportUserAccounts = useDefineApi<any, {
  format: string;
  version: number;
  exportedAt: string;
  users: any[];
}>({
  url: "/api/auth/export",
  method: "GET"
});

export type UserImportPreview = {
  users: Array<{
    userName: string;
    exists: boolean;
    instances: Array<{
      key: string;
      daemonId: string;
      instanceUuid: string;
      nickname: string;
      configAvailable: boolean;
      nodeAvailable: boolean;
      instanceExists: boolean;
      selected: boolean;
    }>;
  }>;
};

export const previewUserImport = useDefineApi<{ data: any }, UserImportPreview>({
  url: "/api/auth/import/preview",
  method: "POST"
});

export const importUserAccounts = useDefineApi<
  { data: { archive: any; selectedInstances: string[] } },
  {
    imported: number;
    skippedUsers: string[];
    linkedInstances: number;
    createdInstances: number;
    instanceIdMappings: Array<{
      userName: string;
      daemonId: string;
      sourceInstanceUuid: string;
      targetInstanceUuid: string;
      nickname: string;
    }>;
    skippedInstances: string[];
  }
>({
  url: "/api/auth/import",
  method: "POST"
});

export const deleteUser = useDefineApi<
  {
    data: string[];
  },
  any
>({
  url: "/api/auth",
  method: "DELETE"
});

export const addUser = useDefineApi<
  {
    data: {
      username: string;
      password: string;
      permission: number;
    };
  },
  {
    uuid: string;
  }
>({
  url: "/api/auth",
  method: "POST"
});

export const editUserInfo = useDefineApi<
  {
    data: {
      config: EditUserInfo;
      uuid: string;
    };
  },
  boolean
>({
  url: "/api/auth",
  method: "PUT"
});

export const updateUserInstance = useDefineApi<
  {
    data: {
      config: {
        instances: UserInstance[];
      };
      uuid: string;
    };
  },
  boolean
>({
  url: "/api/auth",
  method: "PUT"
});

export const overviewInfo = useDefineApi<any, IPanelOverviewResponse>({
  url: "/api/overview"
});

export const editNode = useDefineApi<
  {
    params: {
      uuid: string;
    };
    data: {
      apiKey?: string;
      ip?: string;
      port?: number;
      remarks?: string;
      setting?: any;
    };
  },
  any
>({
  url: "/api/service/remote_service",
  method: "PUT"
});

export const addNode = useDefineApi<
  {
    data: {
      ip: string;
      port: number;
      remarks: string;
      apiKey: string;
    };
  },
  any
>({
  url: "/api/service/remote_service",
  method: "POST"
});

export const deleteNode = useDefineApi<
  {
    params: {
      uuid: string;
    };
  },
  any
>({
  url: "/api/service/remote_service",
  method: "DELETE"
});

export const connectNode = useDefineApi<
  {
    params: {
      uuid: string;
    };
  },
  any
>({
  url: "/api/service/link_remote_service",
  method: "GET"
});

export interface SsoPublicConfig {
  enabled: boolean;
  onlyMode: boolean;
  autoRedirect: boolean;
  providerName: string;
  iconUrl: string;
}

export const ssoConfig = useDefineApi<any, SsoPublicConfig | null>({
  url: "/api/auth/sso/config",
  method: "GET"
});

export const ssoBindLogin = useDefineApi<
  {
    data: {
      username: string;
      password: string;
      code?: string;
    };
  },
  string
>({
  url: "/api/auth/sso/bind",
  method: "POST"
});

export const ssoBindCurrent = useDefineApi<any, boolean>({
  url: "/api/auth/sso/bind-current",
  method: "POST"
});

export const ssoUnbind = useDefineApi<
  {
    data: {
      uuid: string;
    };
  },
  boolean
>({
  url: "/api/auth/sso/unbind",
  method: "PUT"
});

export const registerStatus = useDefineApi<any, { publicRegister: boolean }>({
  url: "/api/auth/register_status",
  method: "GET"
});

export const sendVerificationCode = useDefineApi<
  {
    data: { email: string };
  },
  { success: boolean; message: string }
>({
  url: "/api/auth/send_code",
  method: "POST"
});

export const registerUser = useDefineApi<
  {
    data: { email: string; password: string; code: string };
  },
  string
>({
  url: "/api/auth/register",
  method: "POST"
});

export const sendPasswordResetCode = useDefineApi<
  {
    data: { email: string };
  },
  { success: boolean; message: string }
>({
  url: "/api/auth/password_reset/send_code",
  method: "POST"
});

export const resetPassword = useDefineApi<
  {
    data: { email: string; password: string; code: string };
  },
  boolean
>({
  url: "/api/auth/password_reset/confirm",
  method: "POST"
});

// Redeem code use (local)
export { requestBuyInstanceLocal } from "./redeem";

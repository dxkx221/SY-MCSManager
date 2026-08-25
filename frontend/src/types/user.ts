export interface UserInstance {
  instanceUuid: string;
  daemonId: string;
  hostIp: string;
  remarks?: string;
  status: number;
  nickname: string;
  ie?: string;
  oe?: string;
  endTime?: number;
  lastDatetime?: number;
  stopCommand?: string;
  type?: string;
  processType?: string;
  docker?: Record<string, any>;
  info?: Record<string, any>;
  collaborationRole?: string;
  collaborationPermissions?: string[];
  collaborationOwnerUuid?: string;
  collaborationOwnerName?: string;
  collaborationExpiresAt?: number;
}

export interface BaseUserInfo {
  uuid: string;
  userName: string;
  loginTime: string;
  registerTime: string;
  instances: UserInstance[];
  permission: number;
  apiKey: string;
  isInit: boolean;
  secret: string;
  open2FA: boolean;
  ssoSub: string;
  ssoBound: boolean;
  staffRoleId?: string;
  staffPermissions?: string[];
  force2FA?: boolean;
  loginIpWhitelist?: string[];
  accountExpiresAt?: number;
}

export interface EditUserInfo extends BaseUserInfo {
  passWord?: string;
}

export interface LoginUserInfo extends BaseUserInfo {
  token: string;
}

import bcrypt from "bcryptjs";
import { t } from "i18next";
import { LocalFileSource, QueryWrapper } from "mcsmanager-common";
import md5 from "md5";
import { authenticator } from "otplib";
import { v4 } from "uuid";
import Storage from "../common/storage/sys_storage";
import { IUser } from "../entity/entity_interface";
import { IUserApp, User, UserPassWordType } from "../entity/user";
import { $t } from "../i18n";
import { logger } from "./log";

export class TwoFactorError extends Error {}

class UserSubsystem {
  public readonly objects: Map<string, User> = new Map();

  async initialize() {
    for (const uuid of await Storage.getStorage().list("User")) {
      const user = (await Storage.getStorage().load("User", User, uuid)) as User;
      if (!user) {
        logger.warn(`[UserSubsystem] Skip invalid user data: ${uuid}`);
        continue;
      }
      this.objects.set(uuid, user);
    }
    logger.info($t("TXT_CODE_systemUser.userCount", { n: this.objects.size }));
  }

  async create(config: IUser): Promise<User> {
    const newUuid = v4().replace(/-/gim, "");
    // Initialize necessary user data
    const instance = new User();
    instance.uuid = newUuid;
    instance.registerTime = new Date().toLocaleString();
    // add to the user system
    this.setInstance(newUuid, instance);
    await this.edit(instance.uuid, config);
    // Persistently save user information
    await Storage.getStorage().store("User", instance.uuid, instance);
    return instance;
  }

  async importAccount(config: {
    userName: string;
    passWord: string;
    passWordType: number;
    permission: number;
    registerTime?: string;
    staffRoleId?: string;
    staffPermissions?: string[];
    accountExpiresAt?: number;
  }): Promise<User> {
    const instance = new User();
    instance.uuid = v4().replace(/-/gim, "");
    instance.userName = config.userName;
    instance.passWord = config.passWord;
    instance.passWordType = config.passWordType;
    instance.permission = config.permission;
    instance.registerTime = config.registerTime || new Date().toLocaleString();
    instance.staffRoleId = config.staffRoleId || "";
    instance.staffPermissions = config.staffPermissions || [];
    instance.accountExpiresAt = config.accountExpiresAt || 0;
    this.objects.set(instance.uuid, instance);
    await Storage.getStorage().store("User", instance.uuid, instance);
    return instance;
  }

  // Update user detail
  async edit(uuid: string, config: any) {
    const instance = this.getInstance(uuid);
    if (!instance) return;
    if (config.userName) instance.userName = config.userName;
    if (config.isInit != null) instance.isInit = Boolean(config.isInit);
    if (config.permission != null) instance.permission = Number(config.permission);
    if (config.registerTime) instance.registerTime = config.registerTime;
    if (config.loginTime) instance.loginTime = config.loginTime;
    if (config.apiKey != null) instance.apiKey = config.apiKey;
    if (config.secret != null) instance.secret = String(config.secret);
    if (config.open2FA != null) instance.open2FA = Boolean(config.open2FA);
    if (config.ssoSub != null) instance.ssoSub = String(config.ssoSub);
    if (config.ssoBound != null) instance.ssoBound = Boolean(config.ssoBound);
    if (config.readAnnouncementIds != null) {
      if (!Array.isArray(config.readAnnouncementIds))
        throw new Error("readAnnouncementIds must be an array");
      instance.readAnnouncementIds = Array.from(
        new Set(config.readAnnouncementIds.filter((id: unknown) => typeof id === "string"))
      );
    }
    if (config.staffRoleId != null) instance.staffRoleId = String(config.staffRoleId);
    if (config.staffPermissions != null) instance.staffPermissions = Array.isArray(config.staffPermissions) ? config.staffPermissions.map(String) : [];
    if (config.loginIpWhitelist != null) instance.loginIpWhitelist = Array.isArray(config.loginIpWhitelist) ? config.loginIpWhitelist.map(String).slice(0, 50) : [];
    if (config.accountExpiresAt != null) instance.accountExpiresAt = Math.max(0, Number(config.accountExpiresAt) || 0);
    if (config.force2FA != null) instance.force2FA = Boolean(config.force2FA);
    if (config.instances) this.setUserInstances(uuid, config.instances);
    if (config.passWord) {
      instance.passWordType = UserPassWordType.bcrypt;
      instance.passWord = bcrypt.hashSync(config.passWord, 10);
    }
    await Storage.getStorage().store("User", uuid, instance);
  }

  validatePassword(password = "") {
    if (password.length < 9 || password.length > 36) return false;
    const reg = /(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])/;
    return reg.test(password);
  }

  check2FA(code: string, user: IUser, totpDriftToleranceSteps: number = 0) {
    if (!user.secret)
      throw new Error("Please contact the administrator to reset the account password");
    authenticator.options = { window: totpDriftToleranceSteps };
    const delta = authenticator.checkDelta(code, user?.secret);
    return delta != null;
  }

  checkUser(info: IUser, code2FA?: string, totpDriftToleranceSteps: number = 0) {
    const inputPassword = info.passWord || "";
    let matchedUser = false;
    for (const [uuid, user] of this.objects) {
      if (!user) continue;
      if (user.userName === info.userName) {
        matchedUser = true;
        if (
          user.open2FA &&
          user.secret &&
          !this.check2FA(code2FA || "", user, totpDriftToleranceSteps)
        )
          throw new TwoFactorError(t("TXT_CODE_3d68e43b"));
        if (user.passWordType === UserPassWordType.bcrypt) {
          if (!bcrypt.compareSync(inputPassword, user.passWord))
            throw new Error($t("TXT_CODE_fefbb457"));
        } else {
          if (!(md5(inputPassword) === user.passWord)) throw new Error($t("TXT_CODE_fefbb457"));
        }
      }
    }
    if (!matchedUser) throw new Error($t("TXT_CODE_fefbb457"));
  }

  existUserName(userName: string): boolean {
    let flag = false;
    this.objects.forEach((user) => {
      if (user.userName === userName) return (flag = true);
    });
    return flag;
  }

  setUserInstances(uuid: string, instanceIds: IUserApp[]) {
    const user = this.getInstance(uuid);
    if (!user) return;
    instanceIds.forEach((value) => {
      if (!value.daemonId || !value.instanceUuid)
        throw new Error("Type error, The instances of user must be IUserHaveInstance array.");
    });
    user.instances = [];
    instanceIds.forEach((value) => {
      user.instances.push({
        instanceUuid: String(value.instanceUuid),
        daemonId: String(value.daemonId)
      });
    });
  }
  deleteUserInstances(uuid: string | null, instanceIds: IUserApp[], allUsers = false) {
    if (uuid && allUsers) {
      throw new Error("Type error, The uuid and allUsers cannot be true at the same time.");
    }
    const users = allUsers ? Array.from(this.objects.values()) : [this.getInstance(uuid!)];
    if (!users || users.length === 0) return;
    instanceIds.forEach((value) => {
      if (!value.daemonId || !value.instanceUuid)
        throw new Error("Type error, The instances of user must be IUserHaveInstance array.");
    });
    users.forEach((user) => {
      if (!user) return;
      user.instances = user.instances.filter((value) => {
        for (const instance of instanceIds) {
          if (instance.daemonId === value.daemonId && instance.instanceUuid === value.instanceUuid)
            return false;
        }
        return true;
      });
    });
  }

  getUserByUserName(userName: string) {
    for (const map of this.objects) {
      const user = map[1];
      if (user.userName === userName) return user;
    }
    return null;
  }

  getUserByUuid(uuid: string) {
    return this.objects.get(uuid) || null;
  }

  getInstance(uuid: string) {
    return this.objects.get(uuid);
  }

  setInstance(uuid: string, object: User) {
    this.objects.set(uuid, object);
  }

  hasInstance(uuid: string) {
    return this.objects.has(uuid);
  }

  async deleteInstance(uuid: string) {
    if (this.hasInstance(uuid)) {
      this.objects.delete(uuid);
      await Storage.getStorage().delete("User", uuid);
    }
  }

  getUserBySsoSub(ssoSub: string): User | null {
    for (const [, user] of this.objects) {
      if (user.ssoSub && user.ssoSub === ssoSub) return user;
    }
    return null;
  }

  async unbindSso(uuid: string) {
    const instance = this.getInstance(uuid);
    if (!instance) return;
    instance.ssoSub = "";
    instance.ssoBound = false;
    await Storage.getStorage().store("User", uuid, instance);
  }

  async unbindAllSso(): Promise<number> {
    let count = 0;
    for (const [uuid, user] of this.objects) {
      if (user.ssoBound || user.ssoSub) {
        user.ssoSub = "";
        user.ssoBound = false;
        await Storage.getStorage().store("User", uuid, user);
        count++;
      }
    }
    return count;
  }

  async bindSso(uuid: string, ssoSub: string) {
    const instance = this.getInstance(uuid);
    if (!instance) throw new Error("User not found");
    instance.ssoSub = ssoSub;
    instance.ssoBound = true;
    await Storage.getStorage().store("User", uuid, instance);
  }

  getQueryWrapper() {
    return new QueryWrapper(new LocalFileSource<User>(this.objects));
  }
}

export default new UserSubsystem();

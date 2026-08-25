import userSystem from "./user_service";
import { User } from "../entity/user";
import collaborationService from "./collaboration_service";

export function isHaveInstance(user: User, daemonId: string, instanceUuid: string) {
  if (isTopPermission(user)) return true;
  if (user && user.instances) {
    for (const v of user.instances) {
      if (daemonId === v.daemonId && instanceUuid === v.instanceUuid) return true;
    }
  }
  if (collaborationService.hasInstanceAccess(user.uuid, daemonId, instanceUuid)) return true;
  return false;
}

export function hasInstancePermissionByUuid(uuid: string, daemonId: string, instanceUuid: string, permission: string) {
  const user = userSystem.getInstance(uuid);
  if (!user) return false;
  if (isTopPermission(user)) return true;
  const staffPermissionMap: Record<string, string> = {
    "instance.view": "instances.view",
    "instance.start": "instances.operate",
    "instance.stop": "instances.operate",
    "instance.restart": "instances.operate",
    "instance.kill": "instances.operate",
    "instance.command": "instances.operate",
    "instance.files.view": "instances.files",
    "instance.files.edit": "instances.files",
    "instance.config": "instances.configure",
    "instance.mods": "instances.configure",
    "instance.schedule": "instances.configure",
    "instance.backup": "instances.configure",
    "instance.members": "instances.members"
  };
  const staffPermission = staffPermissionMap[permission];
  if (staffPermission && collaborationService.userHasStaffPermission(user, staffPermission)) return true;
  if (user.instances?.some((item) => item.daemonId === daemonId && item.instanceUuid === instanceUuid)) return true;
  return collaborationService.hasInstanceAccess(uuid, daemonId, instanceUuid, permission);
}

export function isTopPermission(user: User) {
  if (!user) return false;
  return user.permission >= 10 && !user.staffRoleId;
}

export function isTopPermissionByUuid(uuid: string) {
  const user = userSystem.getInstance(uuid);
  if (!user) return false;
  return isTopPermission(user);
}

export function isHaveInstanceByUuid(uuid: string, daemonId: string, instanceUuid: string) {
  const user = userSystem.getInstance(uuid);
  if (!user) return false;
  return isHaveInstance(user, daemonId, instanceUuid);
}

export function getUserByUserName(userName: string) {
  return userSystem.getUserByUserName(userName);
}

import { useAppStateStore } from "@/stores/useAppStateStore";
import { computed, type MaybeRefOrGetter, toValue } from "vue";

export function useInstancePermission(
  daemonId: MaybeRefOrGetter<string | undefined>,
  instanceId: MaybeRefOrGetter<string | undefined>
) {
  const { isAdmin, state } = useAppStateStore();
  const instance = computed(() =>
    state.userInfo?.instances?.find(
      (item) =>
        item.daemonId === toValue(daemonId) && item.instanceUuid === toValue(instanceId)
    )
  );
  const isShared = computed(() => Boolean(instance.value?.collaborationOwnerUuid));
  const permissions = computed(() => new Set(instance.value?.collaborationPermissions || []));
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
  const can = (permission: string) =>
    computed(
      () =>
        (isAdmin.value && !state.userInfo?.staffRoleId) ||
        Boolean(
          staffPermissionMap[permission] &&
            state.userInfo?.staffPermissions?.includes(staffPermissionMap[permission])
        ) ||
        (!isShared.value && Boolean(instance.value)) ||
        permissions.value.has("*") ||
        permissions.value.has(permission)
    );

  return { instance, isShared, can };
}

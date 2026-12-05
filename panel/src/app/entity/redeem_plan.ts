// Redeem Plan entity — reusable instance config template
export default class RedeemPlan {
  id: string = "";
  name: string = "";

  // ─── Duration ───
  durationUnit: string = "hour";   // "hour" | "day" | "month" | "year" | "permanent"
  durationValue: number = 24;      // numeric value (ignored for permanent)

  // ─── Deployment target ───
  productId: number = 1;           // Instance category/product id
  daemonId: string = "";           // Target daemon/node uuid

  // ─── Docker config ───
  image: string = "";
  memory: number = 1024;
  cpu: number = 1;
  networkMode: string = "bridge";

  // ─── Port mapping ───
  portsEnabled: boolean = false;
  ports: string = "";
  extraVolumes: string[] = [];

  // ─── Environment variables ───
  envEnabled: boolean = false;
  env: string = "";

  // ─── Commands & paths ───
  startupCmd: string = "";
  stopCmd: string = "";
  cwd: string = "";
  maxSpace: number = 0;

  // ─── Instance naming ───
  namePrefix: string = "";         // e.g. "MC-"  
  nameSuffixType: string = "userhash"; // "userhash" | "username" | "increment" | "custom" | "random"
  nameSuffixValue: string = "";    // custom text when suffixType="custom"
  instanceCount: number = 0;       // auto-increment counter for suffixType="increment"

  // ─── Meta ───
  note: string = "";
  createdBy: string = "";
  createdAt: number = 0;

  // Supply-API duration override: empty/0 means "inherit the plan duration".
  supplyDurationUnit: string = "";
  supplyDurationValue: number = 0;

  // Only a hash is stored; plaintext tokens are returned once on rotation.
  supplyApiTokenHash: string = "";
}

/** Convert a duration unit + value pair to total hours */
export function durationToHours(unit: string, value: number): number {
  switch (unit) {
    case "day":    return value * 24;
    case "month":  return value * 30 * 24;
    case "year":   return value * 365 * 24;
    case "permanent": return 876000; // 100 years
    case "hour":
    default:       return value;
  }
}

/** Convert duration unit + value to total hours */
export function planDurationToHours(plan: RedeemPlan): number {
  return durationToHours(plan.durationUnit, plan.durationValue);
}

/**
 * Duration applied to codes created through the supply API: the plan-level override
 * wins when configured, otherwise the plan duration is used.
 */
export function planSupplyDurationHours(plan: RedeemPlan): number {
  if (plan.supplyDurationUnit && plan.supplyDurationValue > 0) {
    return durationToHours(plan.supplyDurationUnit, plan.supplyDurationValue);
  }
  return planDurationToHours(plan);
}

/** Format duration for display */
export function formatPlanDuration(plan: RedeemPlan): string {
  if (plan.durationUnit === "permanent") return "永久";
  const map: Record<string, string> = { hour: "小时", day: "天", month: "月", year: "年" };
  return `${plan.durationValue} ${map[plan.durationUnit] || "小时"}`;
}

import { z } from "zod";
export const preferenceSchema=z.object({version:z.number().int().nonnegative(),displayName:z.string().max(80),language:z.enum(["English","Yoruba","Igbo","Hausa","Other"]),largeText:z.boolean(),reducedMotion:z.boolean()}).strict();
export const settingsSchema=z.object({identityName:z.string(),loginEmail:z.string(),contacts:z.array(z.object({kind:z.enum(["email","phone"]),value:z.string(),verified:z.boolean()})),canRequestPasswordReset:z.boolean(),preferences:preferenceSchema});
export type AccountSettings=z.infer<typeof settingsSchema>;
export type AccountPreferences=z.infer<typeof preferenceSchema>;
export const localAccountSettingsEnabled=()=>process.env.NELYO_DEPLOYMENT_ENV==="local"&&!process.env.RENDER&&process.env.NELYO_LOCAL_ACCOUNT_SETTINGS==="1";

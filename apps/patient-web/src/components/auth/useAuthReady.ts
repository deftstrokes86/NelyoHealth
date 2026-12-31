"use client";
import { useSyncExternalStore } from "react";
// The server and the first hydration frame are intentionally disabled. Prevent
// native GET submissions or lost controlled field input before handlers mount.
const subscribe = () => () => {};
const client = () => true;
const server = () => false;
export function useAuthReady() {
  return useSyncExternalStore(subscribe, client, server);
}

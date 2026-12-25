"use client";
// What chat components can do without prop drilling: send a message, refresh the cart,
// show a system note (a local line in the chat, never sent to the model).
import { createContext, useContext } from "react";
import type { ConfirmAction } from "@/lib/agent/policy";

export type ChatActions = {
  send: (text: string, action?: ConfirmAction) => void;
  busy: boolean;
  refreshCart: () => void;
  note: (text: string, tone: NoteTone) => void;
  openCart: () => void; // "Edit cart": focus the sidebar cart, or open the bottom sheet on mobile
};

export type NoteTone = "ok" | "blocked";

export const ChatActionsContext = createContext<ChatActions>({ send: () => {}, busy: false, refreshCart: () => {}, note: () => {}, openCart: () => {} });
export const useChatActions = () => useContext(ChatActionsContext);

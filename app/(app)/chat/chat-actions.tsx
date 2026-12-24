"use client";
// What chat components can do without prop drilling: send a message, refresh the cart.
import { createContext, useContext } from "react";
import type { ConfirmAction } from "@/lib/agent/policy";

export type ChatActions = {
  send: (text: string, action?: ConfirmAction) => void;
  busy: boolean;
  refreshCart: () => void;
};

export const ChatActionsContext = createContext<ChatActions>({ send: () => {}, busy: false, refreshCart: () => {} });
export const useChatActions = () => useContext(ChatActionsContext);

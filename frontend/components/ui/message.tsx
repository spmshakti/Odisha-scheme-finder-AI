import type { ComponentProps } from "react";
import { useRender } from "@base-ui/react/use-render";

// Adapted from the shadcn/ui Message and Bubble Base UI registry components.
export function Message({ align = "start", ...props }: ComponentProps<"div"> & { align?: "start" | "end" }) {
  return <div data-slot="message" data-align={align} {...props} />;
}

export function MessageContent(props: ComponentProps<"div">) {
  return <div data-slot="message-content" {...props} />;
}

export function Bubble({ align = "start", ...props }: ComponentProps<"div"> & { align?: "start" | "end" }) {
  return <div data-slot="bubble" data-align={align} {...props} />;
}

export function BubbleContent({ render, ...props }: useRender.ComponentProps<"div">) {
  return useRender({ defaultTagName: "div", render, props, state: { slot: "bubble-content" } });
}

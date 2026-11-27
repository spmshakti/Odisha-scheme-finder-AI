import type { ComponentProps } from "react";

export function Button({
  variant = "outline",
  className = "",
  ...props
}: ComponentProps<"button"> & { variant?: "primary" | "outline" | "ghost" }) {
  return <button data-slot="button" className={`button button--${variant} ${className}`} {...props} />;
}

export function Textarea({ className = "", ...props }: ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" className={`textarea ${className}`} {...props} />;
}

export function Card({
  as: Element = "section",
  className = "",
  ...props
}: ComponentProps<"section"> & { as?: "section" | "article" }) {
  return <Element data-slot="card" className={`card ${className}`} {...props} />;
}

export function Alert({ className = "", ...props }: ComponentProps<"div">) {
  return <div data-slot="alert" role="alert" className={`alert ${className}`} {...props} />;
}

"use client";

import { Button } from "@ui-sdk/react/button";
import { Toggle } from "@ui-sdk/react/toggle";
import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ComponentProps,
  Ref,
  ReactNode,
} from "react";
import Link from "next/link";
import { VibeTooltip } from "./vibe-tooltip";

type VibeButtonVariant = "primary" | "outline" | "text" | "tab";
type VibeButtonSize = "regular" | "compact";
type VibeButtonShape = "default" | "square";
type VibeButtonTone = "default" | "danger";

interface VibeButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  hint?: string;
  ref?: Ref<HTMLButtonElement>;
  variant?: VibeButtonVariant;
  size?: VibeButtonSize;
  shape?: VibeButtonShape;
  tone?: VibeButtonTone;
  wrap?: boolean;
}

interface VibeLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  prefetch?: ComponentProps<typeof Link>["prefetch"];
  onNavigate?: ComponentProps<typeof Link>["onNavigate"];
  children: ReactNode;
  variant?: VibeButtonVariant;
  size?: VibeButtonSize;
  shape?: VibeButtonShape;
  tone?: VibeButtonTone;
  wrap?: boolean;
}

function actionPresentation(
  component: "button" | "link",
  variant: VibeButtonVariant,
  size: VibeButtonSize,
  shape: VibeButtonShape,
  tone: VibeButtonTone,
  wrap: boolean,
  className?: string,
) {
  const classes = [
    "vibe-button",
    `vibe-button--${variant}`,
    `vibe-button--${size}`,
    shape === "square" ? "vibe-button--square" : null,
    tone === "danger" ? "vibe-button--danger" : null,
    wrap ? "vibe-button--wrap" : null,
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    className: classes,
    "data-vibe-component": component,
    "data-vibe-variant": variant,
    "data-vibe-size": size,
    "data-vibe-shape": shape,
    "data-vibe-tone": tone,
  };
}

export function VibeButton(props: VibeButtonProps) {
  return <VibeButtonSurface {...props} sdk />;
}

export function VibeButtonSurface({
  children,
  className,
  hint,
  ref,
  size = "regular",
  shape = "default",
  variant = shape === "square" ? "text" : "outline",
  tone = "default",
  wrap = false,
  sdk = false,
  ...props
}: VibeButtonProps & { sdk?: boolean }) {
  const presentation = actionPresentation("button", variant, size, shape, tone, wrap, className);
  const button = sdk ? (
    <Button
      ref={ref}
      {...presentation}
      {...props}
      focusableWhenDisabled={!!hint && !props["aria-busy"]}
      onClick={props.onClick as ComponentProps<typeof Button>["onClick"]}
    >
      {children}
    </Button>
  ) : <button ref={ref} {...presentation} {...props}>{children}</button>;
  const label = hint ?? (shape === "square" ? props["aria-label"] : undefined);
  return label ? <VibeTooltip label={label}>{button}</VibeTooltip> : button;
}

type VibeToggleProps = Omit<VibeButtonProps, "onClick" | "type" | "value"> &
  Pick<ComponentProps<typeof Toggle>, "onPressedChange" | "pressed" | "value">;

export function VibeToggle({ children, onPressedChange, pressed, value, ...props }: VibeToggleProps) {
  return (
    <Toggle
      onPressedChange={onPressedChange}
      pressed={pressed}
      value={value}
      render={<VibeButtonSurface {...props}>{children}</VibeButtonSurface>}
    />
  );
}

export function VibeLink({
  children,
  onNavigate,
  prefetch,
  className,
  size = "regular",
  shape = "default",
  variant = shape === "square" ? "text" : "outline",
  tone = "default",
  wrap = false,
  ...props
}: VibeLinkProps) {
  const presentation = actionPresentation("link", variant, size, shape, tone, wrap, className);
  const link = typeof props.href === "string" && props.href.startsWith("/") ? (
    <Link onNavigate={onNavigate} prefetch={prefetch} {...presentation} {...props} href={props.href}>
      {children}
    </Link>
  ) : (
    <a {...presentation} {...props}>{children}</a>
  );
  return shape === "square" ? <VibeTooltip label={props["aria-label"]}>{link}</VibeTooltip> : link;
}

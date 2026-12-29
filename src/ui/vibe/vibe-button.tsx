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

type VibeButtonVariant = "primary" | "outline" | "text" | "tab";
type VibeButtonSize = "regular" | "compact";
type VibeButtonShape = "default" | "square" | "circle";
type VibeButtonTone = "default" | "danger";

interface VibeButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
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

function actionClasses(
  variant: VibeButtonVariant,
  size: VibeButtonSize,
  shape: VibeButtonShape,
  tone: VibeButtonTone,
  wrap: boolean,
  className?: string,
) {
  return [
    "vibe-button",
    `vibe-button--${variant}`,
    `vibe-button--${size}`,
    shape === "default" ? null : `vibe-button--${shape}`,
    tone === "danger" ? "vibe-button--danger" : null,
    wrap ? "vibe-button--wrap" : null,
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export function VibeButton(props: VibeButtonProps) {
  return <VibeButtonSurface {...props} sdk />;
}

export function VibeButtonSurface({
  children,
  className,
  ref,
  variant = "outline",
  size = "regular",
  shape = "default",
  tone = "default",
  wrap = false,
  sdk = false,
  ...props
}: VibeButtonProps & { sdk?: boolean }) {
  const presentation = {
    ref,
    className: actionClasses(variant, size, shape, tone, wrap, className),
    "data-vibe-component": "button",
    "data-vibe-variant": variant,
    "data-vibe-size": size,
    "data-vibe-shape": shape,
    "data-vibe-tone": tone,
  };
  return sdk
    ? <Button {...presentation} {...props} onClick={props.onClick as ComponentProps<typeof Button>["onClick"]}>{children}</Button>
    : <button {...presentation} {...props}>{children}</button>;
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
  variant = "outline",
  size = "regular",
  shape = "default",
  tone = "default",
  wrap = false,
  ...props
}: VibeLinkProps) {
  const classNames = actionClasses(variant, size, shape, tone, wrap, className);
  if (typeof props.href === "string" && props.href.startsWith("/")) {
    return (
      <Link
        onNavigate={onNavigate}
        prefetch={prefetch}
        className={classNames}
        data-vibe-component="link"
        data-vibe-variant={variant}
        data-vibe-size={size}
        data-vibe-shape={shape}
        data-vibe-tone={tone}
        {...props}
        href={props.href}
      >
        {children}
      </Link>
    );
  }
  return (
    <a
      className={classNames}
      data-vibe-component="link"
      data-vibe-variant={variant}
      data-vibe-size={size}
      data-vibe-shape={shape}
      data-vibe-tone={tone}
      {...props}
    >
      {children}
    </a>
  );
}

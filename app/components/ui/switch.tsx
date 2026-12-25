import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/** On/off setting that applies at once. The label is part of the control. */
export function Switch({
  checked,
  onCheckedChange,
  className,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange" | "onClick" | "role" | "type"> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <button
      {...rest}
      aria-checked={checked}
      className={cx("ui-switch", className)}
      onClick={() => onCheckedChange(!checked)}
      role="switch"
      type="button"
    >
      <span aria-hidden="true" className="ui-switch__track" />
      <span>{children}</span>
    </button>
  );
}

import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ChevronRightIcon, cx } from "@/app/components/ui";

/**
 * A titled group of cards. Every Practice tab renders its groups with it, so the
 * heading, its hover and focus frame, and the collapsed state look the same.
 */
export function PracticeTimeGroup({
  label,
  count,
  collapsed = false,
  onToggle,
  className,
  children,
  ...section
}: Readonly<Omit<ComponentPropsWithoutRef<"section">, "onToggle"> & {
  label: string;
  count: number;
  collapsed?: boolean;
  onToggle?: () => void;
  children: ReactNode;
}>) {
  return (
    <section {...section} className={cx("practice-time-group", collapsed && "is-collapsed", className)}>
      <h2 className="practice-time-group__heading">
        <button
          aria-expanded={!collapsed}
          className="practice-time-group__toggle"
          aria-hidden={!onToggle || undefined}
          inert={!onToggle}
          onClick={onToggle}
          type="button"
        >
          <span aria-hidden="true" className="practice-time-group__chevron">
            <ChevronRightIcon size={15} />
          </span>
          <span className="practice-time-group__title">{label}</span>
          <span className="practice-time-group__count">{count}</span>
        </button>
      </h2>
      {!collapsed && <div className="practice-time-group__list">{children}</div>}
    </section>
  );
}

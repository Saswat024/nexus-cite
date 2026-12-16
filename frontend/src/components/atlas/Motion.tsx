import type { LucideIcon } from "lucide-react";

export function IconSwap({
  active,
  idle: Idle,
  alternate: Alternate,
}: {
  active: boolean;
  idle: LucideIcon;
  alternate: LucideIcon;
}) {
  return (
    <span aria-hidden="true" className="t-icon-swap" data-state={active ? "b" : "a"}>
      <Idle className="t-icon size-4" data-icon="a" />
      <Alternate className="t-icon size-4" data-icon="b" />
    </span>
  );
}

// A stable ref plays the entrance only when the heading mounts.
function reveal(block: HTMLDivElement | null) {
  if (!block) return;
  block.classList.remove("is-shown");
  void block.offsetHeight;
  block.classList.add("is-shown");
}

export function Intro({ title, description }: { title: string; description: string }) {
  return (
    <div ref={reveal} className="t-stagger">
      <h2 className="t-stagger-line t-stagger-line--1 text-xl font-semibold tracking-tight sm:text-2xl">
        {title}
      </h2>
      <p className="t-stagger-line t-stagger-line--2 mt-2 text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

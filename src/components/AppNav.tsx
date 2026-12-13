"use client";

import { usePathname } from "next/navigation";
import { SignOutButton } from "@/components/SignOutButton";
import {
  segmentedControlItemVariants,
  segmentedControlRootClassName,
} from "@/lib/segmented-control";
import type { UserRole } from "@/lib/auth/session";

const navItemsByRole: Record<UserRole, readonly { href: string; label: string }[]> = {
  // No in-app link for the QR ticket: attendees land on /dashboard directly
  // (after login), so a self-link here would be redundant.
  attendee: [],
  organization: [
    { href: "/scan", label: "Scanner" },
    { href: "/events", label: "Add Event" },
    { href: "/members", label: "Members" },
  ],
  "super-admin": [
    { href: "/scan", label: "Scanner" },
    { href: "/events", label: "Add Event" },
    { href: "/organizations", label: "Organizations" },
    { href: "/accounts", label: "Accounts" },
    { href: "/members", label: "Members" },
  ],
};

const navItemClassName = segmentedControlItemVariants({
  size: "sm",
  state: "current",
});

function preloadScanner() {
  if (typeof window === "undefined") {
    return;
  }

  void import("@/components/QRScanner");
  void import("@/components/AttendanceDashboard");
}

function SegmentedPageNav({
  items,
  pathname,
}: {
  items: readonly { href: string; label: string }[];
  pathname: string;
}) {
  return (
    <nav aria-label="Pages" className={segmentedControlRootClassName}>
      {items.map((item) => (
        <a
          aria-current={pathname === item.href ? "page" : undefined}
          className={navItemClassName}
          href={item.href}
          key={item.href}
          onFocus={item.href === "/scan" ? preloadScanner : undefined}
          onMouseEnter={item.href === "/scan" ? preloadScanner : undefined}
        >
          {item.label}
        </a>
      ))}
    </nav>
  );
}

export function AppNav({ role }: { role: UserRole }) {
  const pathname = usePathname();

  return (
    <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:gap-3">
      <SegmentedPageNav items={navItemsByRole[role]} pathname={pathname} />
      <SignOutButton />
    </div>
  );
}

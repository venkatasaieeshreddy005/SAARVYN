import { Ph } from "@/components/ui/icons.js";
import * as DM from "@radix-ui/react-dropdown-menu";
import { ROLE_LABEL } from "@saarvyn/shared";
import { Command } from "cmdk";
import { Link } from "@/lib/router.jsx";
import { usePathname, useRouter } from "@/lib/router.jsx";
import { useEffect, useState } from "react";
import { api } from "@/lib/api.js";
import { useApi, useAuth, useRequireRole } from "@/lib/auth.jsx";
import { when } from "@/lib/format.js";
import { useRealtime } from "@/lib/socket.js";
import { SKIN_OF_APP, Skin } from "@/lib/theme.jsx";
import { Drawer, Tabs } from "../ui/overlays.jsx";
import { Button, Chip, IconButton, PageSkeleton, Select, cx } from "../ui/primitives.jsx";
import { ChatPanel } from "./chat-panel.jsx";
import { HandshakeIntro, SIGNED_IN_INTRO_KEY } from "../public/intro.jsx";
import { APP_ROLES, NAV, QUICK_ACTIONS } from "./nav.js";
const icon = (name, active = false) => {
  const C = Ph[name] ?? Ph.Circle;
  return <C size={20} weight={active ? "bold" : "regular"} />;
};
/** Shared shell for all signed in apps (03 §0). */
export function AppShell({ app, children }) {
  const skin = SKIN_OF_APP[app] ?? "dash";
  const roles = app === "branch" ? ["BRANCH_MANAGER", "SUPER_ADMIN", "OPS_ADMIN"] : APP_ROLES[app];
  const { me, ready } = useRequireRole(roles);
  const path = usePathname();
  const router = useRouter();
  const { logout, can, viewAs } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);
  const [notifs, setNotifs] = useState(false);
  const [chat, setChat] = useState(false);
  // Once after signing in: the handshake intro in this area's colours.
  const [intro, setIntro] = useState(() => {
    try {
      const on = sessionStorage.getItem(SIGNED_IN_INTRO_KEY) === "1" && !navigator.webdriver;
      sessionStorage.removeItem(SIGNED_IN_INTRO_KEY);
      return on;
    } catch {
      return false;
    }
  });
  useEffect(() => setCollapsed(!!me?.user.sidebarCollapsed), [me?.user.sidebarCollapsed]);
  useEffect(() => {
    const h = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  useRealtime({}, ["/notifications"]);
  // Admins opening /branch must be in View as branch mode.
  useEffect(() => {
    if (ready && app === "branch" && me && me.role !== "BRANCH_MANAGER" && !me.viewAs)
      router.replace("/admin/branches");
  }, [ready, app, me, router]);
  if (!ready || !me) {
    return (
      <div className="p-6">
        <Skin value={skin} />
        <PageSkeleton />
      </div>
    );
  }
  const items = (NAV[app] ?? []).filter((n) => (!n.perm || can(n.perm)) && (!n.demo || me.featureFlags.demoMode));
  const current = [...items]
    .filter((n) => n.href && (path === n.href || path.startsWith(`${n.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
  const toggleCollapse = () => {
    setCollapsed((c) => !c);
    void api("/users/me/preferences", {
      method: "PATCH",
      body: { sidebarCollapsed: !collapsed },
      idempotent: false,
    }).catch(() => undefined);
  };
  return (
    <div className="flex min-h-screen bg-bg text-text">
      <Skin value={skin} />
      {intro ? <HandshakeIntro skin={skin} onDone={() => setIntro(false)} /> : null}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      <aside
        className={cx(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-bg-subtle transition-[width] duration-500 md:flex",
          "shell-side",
          collapsed ? "w-16" : "w-60",
        )}
        aria-label="Main navigation"
      >
        <SidebarContent items={items} path={path} collapsed={collapsed} onToggle={toggleCollapse} />
      </aside>
      {mobile ? (
        <div className="fixed inset-0 z-40 md:hidden">
          <button className="absolute inset-0 bg-black/50" aria-label="Close menu" onClick={() => setMobile(false)} />
          <aside className="drawer shell-side relative flex h-full w-60 flex-col bg-bg-subtle" data-state="open">
            <SidebarContent items={items} path={path} collapsed={false} onNavigate={() => setMobile(false)} />
          </aside>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        {me.viewAs ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 bg-warning px-4 py-2 body-5 text-black"
          >
            <span>Viewing {me.viewAs.city} as manager. Every action is logged under your name.</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                await viewAs(null);
                router.push("/admin/branches");
              }}
            >
              Exit
            </Button>
          </div>
        ) : null}
        <header className="shell-head sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border px-4">
          <IconButton label="Open menu" className="md:hidden" onClick={() => setMobile(true)}>
            <Ph.List size={20} />
          </IconButton>
          {me.role === "SUPER_ADMIN" || me.role === "OPS_ADMIN" ? (
            <BranchSwitcher />
          ) : (
            <span className="title-4 text-muted">
              {me.user.branchCity ?? me.user.partnerName ?? ROLE_LABEL[me.role]}
            </span>
          )}
          {current ? (
            <span className="hidden items-center gap-2 body-6 text-muted md:inline-flex">
              <span aria-hidden="true">/</span>
              <b className="font-medium text-text">{current.label}</b>
            </span>
          ) : null}
          <span className="live-pill hidden sm:inline-flex" title="Updates arrive live">
            <i aria-hidden="true" /> Live
          </span>
          {me.featureFlags.demoMode && ["admin", "partner"].includes(app) ? (
            <Chip tone="info">Simulated partner data</Chip>
          ) : null}
          {me.featureFlags.demoMode && app === "admin" ? <SimClock /> : null}
          <div className="flex-1" />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setPalette(true)}
            icon={<Ph.MagnifyingGlass size={16} />}
            className="hidden sm:inline-flex"
          >
            Search <kbd className="caption-5 font-mono text-muted">Ctrl K</kbd>
          </Button>
          <IconButton label="Search" className="sm:hidden" onClick={() => setPalette(true)}>
            <Ph.MagnifyingGlass size={20} />
          </IconButton>
          <NotificationBell onOpen={() => setNotifs(true)} />
          {can("ai.chat") ? (
            <IconButton label="Open AI assistant" onClick={() => setChat(true)}>
              <Ph.Sparkle size={20} />
            </IconButton>
          ) : null}
          <UserMenu
            name={me.user.name}
            role={me.role}
            onLogout={async () => {
              await logout();
              router.push("/login");
            }}
          />
        </header>
        {me.actingManagerFor.length && app === "admin" ? (
          <div className="border-b border-border bg-surface px-4 py-2 caption-2 text-muted">
            Acting manager: you, for {me.actingManagerFor.map((b) => b.city).join(", ")}.
          </div>
        ) : null}
        <main id="main" className="mx-auto w-full max-w-content flex-1 p-4 md:p-6">
          {/* Re-keyed on every page so each page fades in, like the template's dashboard views. */}
          <div key={path} className="view-in">
            {children}
          </div>
        </main>
      </div>
      <CommandPalette open={palette} onOpenChange={setPalette} role={me.role} items={items.filter((n) => n.href)} />
      <NotificationCenter open={notifs} onOpenChange={setNotifs} />
      <Drawer open={chat} onOpenChange={setChat} title={me.role === "SUPER_ADMIN" ? "Business Advisor" : "Ops Copilot"}>
        <ChatPanel />
      </Drawer>
    </div>
  );
}
function SidebarContent({ items, path, collapsed, onToggle, onNavigate }) {
  const active = (href) => path === href || (href.split("/").length > 2 && path.startsWith(`${href}/`));
  return (
    <>
      <div className="flex h-16 items-center justify-between gap-2 px-4">
        <Link href="/" className="flex items-center gap-2" aria-label="SAARVYN home">
          <img src="/brand/saarvyn-icon.svg" alt="" width={32} height={32} className="rounded-lg" />
          {!collapsed ? <span className="title-3">SAARVYN</span> : null}
        </Link>
        {onToggle && !collapsed ? (
          <IconButton label="Collapse sidebar" size={32} onClick={onToggle}>
            <Ph.SidebarSimple size={20} />
          </IconButton>
        ) : null}
      </div>
      {onToggle && collapsed ? (
        <IconButton label="Expand sidebar" className="mx-auto" onClick={onToggle}>
          <Ph.SidebarSimple size={20} />
        </IconButton>
      ) : null}
      <nav className="flex flex-1 flex-col gap-0.5 overflow-auto px-2 pb-4">
        {items.map((n, i) => {
          if (n.section) {
            // A section label is shown only when at least one page follows it before the next section.
            const next = items[i + 1];
            if (!next || next.section || collapsed) return null;
            return (
              <div key={`s-${n.section}`} className="side-label">
                {n.section}
              </div>
            );
          }
          const a = active(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={onNavigate}
              aria-current={a ? "page" : undefined}
              title={collapsed ? n.label : undefined}
              className={cx(
                "press flex items-center gap-3 rounded-lg px-3 py-2 title-4 transition-colors duration-300",
                a ? "side-on text-text" : "text-muted hover:bg-surface-hover hover:text-text",
                collapsed && "justify-center px-0",
              )}
            >
              {icon(n.icon, a)}
              {!collapsed ? <span>{n.label}</span> : <span className="sr-only">{n.label}</span>}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
function BranchSwitcher() {
  const { viewAs } = useAuth();
  const q = useApi("/branches");
  const router = useRouter();
  const live = (q.data?.items ?? []).filter((b) => ["ACTIVE", "PAUSED", "DRAFT"].includes(b.status));
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="branch-switch" className="sr-only">
        Branch
      </label>
      <Select
        id="branch-switch"
        value=""
        onChange={async (e) => {
          if (!e.target.value) return;
          await viewAs(e.target.value);
          router.push("/branch");
        }}
        options={live.map((b) => ({ value: b.id, label: `View as ${b.city}` }))}
        placeholder="All branches"
        className="w-auto py-1"
      />
    </div>
  );
}
function SimClock() {
  const q = useApi("/demo/simulator/status", {
    refetchInterval: 10_000,
  });
  if (!q.data?.running) return null;
  return (
    <Chip tone="ai">
      Simulated time{" "}
      {q.data.simTime
        ? new Date(q.data.simTime).toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })
        : ""}{" "}
      · {q.data.speed}x
    </Chip>
  );
}
function UserMenu({ name, role, onLogout }) {
  const router = useRouter();
  return (
    <DM.Root>
      <DM.Trigger asChild>
        <button
          className="press flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-surface-hover"
          aria-label="Account menu"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent caption-3 text-accent-contrast">
            {name
              .split(" ")
              .map((x) => x[0])
              .join("")
              .slice(0, 2)}
          </span>
          <span className="hidden flex-col items-start lg:flex">
            <span className="title-5">{name}</span>
            <span className="caption-5 text-muted">{ROLE_LABEL[role]}</span>
          </span>
        </button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" className="z-50 min-w-48 rounded-xl border border-border bg-surface-raised p-1">
          <DM.Item
            onSelect={() => router.push("/account")}
            className="cursor-pointer rounded-lg px-3 py-2 body-6 outline-none data-[highlighted]:bg-surface-hover"
          >
            Profile and sessions
          </DM.Item>
          <DM.Item
            onSelect={() => router.push("/account?tab=password")}
            className="cursor-pointer rounded-lg px-3 py-2 body-6 outline-none data-[highlighted]:bg-surface-hover"
          >
            Change password
          </DM.Item>
          <DM.Separator className="my-1 h-px bg-border" />
          <DM.Item
            onSelect={onLogout}
            className="cursor-pointer rounded-lg px-3 py-2 body-6 text-danger outline-none data-[highlighted]:bg-surface-hover"
          >
            Sign out
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}
function NotificationBell({ onOpen }) {
  const q = useApi("/notifications", { refetchInterval: 60_000 });
  return (
    <IconButton
      label={`Notifications${q.data?.unread ? `, ${q.data.unread} unread` : ""}`}
      onClick={onOpen}
      className="relative"
    >
      <Ph.Bell size={20} />
      {q.data?.unread ? (
        <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 caption-5 text-white">
          {q.data.unread > 99 ? "99+" : q.data.unread}
        </span>
      ) : null}
    </IconButton>
  );
}
function NotificationCenter({ open, onOpenChange }) {
  const router = useRouter();
  const list = (tab) => (
    <NotifList
      tab={tab}
      onGo={(l) => {
        onOpenChange(false);
        router.push(l);
      }}
    />
  );
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Notifications" width="max-w-md">
      <div className="mb-3 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => void api("/notifications/read-all", { method: "POST" })}>
          Mark all read
        </Button>
      </div>
      <Tabs
        tabs={[
          { value: "all", label: "All", content: list("") },
          { value: "alerts", label: "Alerts", content: list("alerts") },
          { value: "ai", label: "AI", content: list("ai") },
          { value: "mentions", label: "Mentions", content: list("mentions") },
        ]}
      />
    </Drawer>
  );
}
function NotifList({ tab, onGo }) {
  const q = useApi(`/notifications${tab ? `?tab=${tab}` : ""}`);
  if (q.isLoading) return <PageSkeleton rows={4} />;
  if (!q.data?.items.length) return <p className="body-6 text-muted">Nothing new.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {q.data.items.map((n) => (
        <li key={n._id} className={cx("rounded-xl border p-3", n.readAt ? "border-border" : "border-accent")}>
          <button
            className="flex w-full flex-col items-start gap-1 text-left"
            onClick={async () => {
              await api(`/notifications/${n._id}/read`, { method: "POST" }).catch(() => undefined);
              if (n.link) onGo(n.link);
            }}
          >
            <span className="body-5">{n.title}</span>
            {n.body ? <span className="caption-5 text-muted">{n.body}</span> : null}
            <span className="caption-5 font-mono text-muted">{when(n.createdAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
/** Command palette (Ctrl+K / ⌘K): parcels, agents, branches, customers, tickets, quick actions; keyboard navigable. */
function CommandPalette({ open, onOpenChange, role, items }) {
  const [q, setQ] = useState("");
  const [groups, setGroups] = useState([]);
  const router = useRouter();
  useEffect(() => {
    if (q.trim().length < 2) {
      setGroups([]);
      return;
    }
    const t = setTimeout(() => {
      void api(`/search?q=${encodeURIComponent(q)}`)
        .then((r) => setGroups(r.groups))
        .catch(() => setGroups([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  const go = (href) => {
    onOpenChange(false);
    setQ("");
    router.push(href);
  };
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-24"
      onClick={() => onOpenChange(false)}
    >
      <Command
        label="Command palette"
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-surface-raised"
        onClick={(e) => e.stopPropagation()}
        shouldFilter={false}
      >
        <Command.Input
          autoFocus
          value={q}
          onValueChange={setQ}
          placeholder="Search parcels, agents, branches, customers, tickets"
          className="w-full border-b border-border bg-transparent px-4 py-3 body-6 outline-none"
          onKeyDown={(e) => e.key === "Escape" && onOpenChange(false)}
        />
        <Command.List className="max-h-96 overflow-auto p-2">
          <Command.Empty className="p-4 body-6 text-muted">No results.</Command.Empty>
          {groups.map((g) => (
            <Command.Group key={g.kind} heading={g.kind} className="caption-3 text-muted">
              {g.items.map((it) => (
                <Command.Item
                  key={`${g.kind}${it.id}`}
                  value={`${g.kind}-${it.id}`}
                  onSelect={() => go(it.href)}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 body-6 text-text data-[selected=true]:bg-surface-hover"
                >
                  <span className="font-mono">{it.label}</span>
                  <span className="caption-5 text-muted">{it.sub}</span>
                </Command.Item>
              ))}
            </Command.Group>
          ))}
          <Command.Group heading="Actions" className="caption-3 text-muted">
            {(QUICK_ACTIONS[role] ?? []).map((a) => (
              <Command.Item
                key={a.href + a.label}
                value={`action-${a.label}`}
                onSelect={() => go(a.href)}
                className="cursor-pointer rounded-lg px-3 py-2 body-6 text-text data-[selected=true]:bg-surface-hover"
              >
                {a.label}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Pages" className="caption-3 text-muted">
            {items
              .filter((i) => !q || i.label.toLowerCase().includes(q.toLowerCase()))
              .map((i) => (
                <Command.Item
                  key={i.href}
                  value={`page-${i.href}`}
                  onSelect={() => go(i.href)}
                  className="cursor-pointer rounded-lg px-3 py-2 body-6 text-text data-[selected=true]:bg-surface-hover"
                >
                  {i.label}
                </Command.Item>
              ))}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}

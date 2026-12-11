import { useState, type ReactNode } from 'react';
import { SideMenu } from './SideMenu';
import { AuraAvatar } from '../avatar/AuraAvatar';
import { useMe } from '../avatar/AvatarContext';
import { Activity, HeartPulse, Home, ShieldCheck, SlidersHorizontal, UserRound, type LucideIcon } from 'lucide-react';
import { AuraBackground } from './AuraBackground';
import './aura-background.css';
import {
  AuraLogoIcon,
  LockIcon,
  MenuIcon,
  MoonIcon,
  SunIcon,
} from './Icons';

export type AppTab =
  | 'aura-home'
  | 'modes'
  | 'activity'
  | 'health-hub'
  | 'privacy'
  | 'dashboard'
  | 'report'
  | 'checkin'
  | 'routine'
  | 'food'
  | 'goals'
  | 'plan-goals'
  | 'bucket-list'
  | 'ask'
  | 'exercise'
  | 'health'
  | 'phone'
  | 'apps'
  | 'vault'
  | 'profile'
  | 'permissions'
  | 'about'
  | 'me';
export type ThemeMode = 'dark' | 'light' | 'system';

type GroupId = 'home' | 'modes' | 'activity' | 'health' | 'privacy' | 'me-main' | 'wellness' | 'settings';

interface Group {
  id: GroupId;
  label: string;
  icon: LucideIcon;
  tabs: AppTab[];
}

/** The six primary destinations shown in both desktop and mobile navigation. */
export const GROUPS: Group[] = [
  { id: 'home', label: 'Home', icon: Home, tabs: ['aura-home'] },
  { id: 'modes', label: 'Modes', icon: SlidersHorizontal, tabs: ['modes'] },
  { id: 'activity', label: 'Activity', icon: Activity, tabs: ['activity'] },
  { id: 'health', label: 'Health', icon: HeartPulse, tabs: ['health-hub'] },
  { id: 'privacy', label: 'Privacy', icon: ShieldCheck, tabs: ['privacy'] },
  { id: 'me-main', label: 'Me', icon: UserRound, tabs: ['me'] },
];

/** Legacy wellness and account screens remain available from the drawer. */
const MENU_GROUPS: Group[] = [
  {
    id: 'wellness',
    label: 'Wellness',
    icon: Home,
    tabs: [
      'dashboard', 'checkin', 'food', 'exercise', 'health', 'routine',
      'report', 'goals', 'ask', 'plan-goals', 'bucket-list', 'apps', 'phone',
    ],
  },
  { id: 'settings', label: 'Account & settings', icon: UserRound, tabs: ['profile', 'permissions', 'vault', 'about'] },
];

const TITLES: Record<AppTab, string> = {
  'aura-home': 'Home',
  modes: 'Modes',
  activity: 'Activity',
  'health-hub': 'Health',
  privacy: 'Privacy',
  dashboard: 'Home',
  report: 'Weekly report',
  checkin: 'Track',
  routine: 'Routine',
  food: 'Track',
  exercise: 'Track',
  health: 'Track',
  goals: 'Goals',
  'plan-goals': 'Life goals',
  'bucket-list': 'Bucket list',
  ask: 'Ask AURA',
  me: 'Me',
  profile: 'Profile',
  permissions: 'Permissions',
  phone: 'Phone & band data',
  apps: 'App usage',
  vault: 'My data & privacy',
  about: 'About AURA',
};

export const groupOf = (tab: AppTab): Group => [...GROUPS, ...MENU_GROUPS].find((g) => g.tabs.includes(tab)) ?? GROUPS[0];

interface AppShellProps {
  tab: AppTab;
  onTabChange: (tab: AppTab) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onLock: () => void;
  hasDemo: boolean;
  children: ReactNode;
}

export function AppShell({ tab, onTabChange, theme, onToggleTheme, onLock, hasDemo, children }: AppShellProps) {
  const me = useMe();
  const group = groupOf(tab);
  const inMenu = MENU_GROUPS.some((g) => g.id === group.id);
  const [menuOpen, setMenuOpen] = useState(false);

  const navButton = (g: Group, cls: string) => {
    const Icon = g.icon;
    const active = g.id === group.id;
    return (
      <button
        key={g.id}
        type="button"
        className={`${cls} ${active ? 'active' : ''}`}
        aria-current={active ? 'page' : undefined}
        onClick={() => onTabChange(g.tabs[0])}
      >
        {g.id === 'me-main' ? (
          <span className="aura-nav-avatar-wrap">
            <AuraAvatar choice={me.choice} photo={me.photo} name={me.name} size={20} />
          </span>
        ) : (
          <Icon size={20} />
        )}
        <span>{g.label}</span>
      </button>
    );
  };

  return (
    <div className="aura-shell">
      <AuraBackground />
      <aside className="aura-sidebar" aria-label="Primary navigation">
        <div className="aura-brand">
          <div className="aura-logo-mark">
            <AuraLogoIcon size={20} />
          </div>
          <div className="aura-brand-text">
            <span className="aura-brand-name">AURA</span>
            <span className="aura-brand-tag">Personal Intelligence</span>
          </div>
        </div>
        <nav className="aura-nav">
          {GROUPS.map((g) => navButton(g, 'aura-nav-btn'))}
        </nav>
        <div className="aura-sidebar-footer">
          <button type="button" className="aura-nav-btn" onClick={onToggleTheme}>
            {theme === 'dark' ? <SunIcon size={18} /> : <MoonIcon size={18} />}
            <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>
          <button type="button" className="aura-nav-btn" onClick={onLock}>
            <LockIcon size={18} />
            <span>Lock</span>
          </button>
        </div>
      </aside>

      <div className="aura-main-col">
        <header className="aura-topbar">
          <div className="aura-topbar-left">
            {inMenu ? (
              <button type="button" className="btn ghost icon-only" onClick={() => onTabChange('aura-home')} aria-label="Back to Home">
                ‹
              </button>
            ) : (
              <button type="button" className="btn ghost icon-only" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen}>
                <MenuIcon size={22} />
              </button>
            )}
            {tab !== 'aura-home' && tab !== 'routine' && <h1 className="aura-page-title">{TITLES[tab]}</h1>}
          </div>
          <div className="aura-topbar-actions">
            <button type="button" className="btn ghost icon-only" onClick={() => setMenuOpen(true)} aria-label="Open menu and profile" title="Menu" style={{ padding: 2 }}>
              <AuraAvatar choice={me.choice} photo={me.photo} name={me.name} size={30} />
            </button>
          </div>
        </header>

        <main className="aura-content">
          {hasDemo && (tab === 'dashboard' || tab === 'report') && (
            <button type="button" className="demo-strip" onClick={() => onTabChange('vault')}>
              <span className="pill demo">DEMO</span>
              <span>Showing sample data</span>
              <span className="muted">Manage ›</span>
            </button>
          )}
          {children}
        </main>
      </div>

      <nav className="aura-mobile-nav" aria-label="Main">
        {GROUPS.map((g) => navButton(g, 'aura-mobile-nav-btn'))}
      </nav>

      <SideMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        tab={tab}
        onNavigate={onTabChange}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onLock={onLock}
      />

    </div>
  );
}

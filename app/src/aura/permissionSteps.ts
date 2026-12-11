import type { LucideIcon } from 'lucide-react';
import {
  Bell,
  BellRing,
  CalendarDays,
  Eye,
  Mic,
  MoonStar,
  PhoneCall,
  Smartphone,
} from 'lucide-react';

export const PERMISSION_STEPS = [
  {
    id: 'microphone',
    title: 'Microphone',
    icon: Mic,
    why: 'So you can talk to AURA.',
    never: "AURA doesn't record in the background. It only listens after you tap the orb.",
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
  {
    id: 'usage',
    title: 'Usage access',
    icon: Smartphone,
    why: 'To see which app is open, for Focus and your Time Map.',
    never: "AURA never reads what's inside your apps.",
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
  {
    id: 'accessibility',
    title: 'Accessibility service',
    icon: Eye,
    why: 'To show the focus screen when you open an app you chose to limit.',
    never: "AURA uses it only for focus and automations you ask for. It doesn't read your screen, passwords or messages, and nothing is collected or sent.",
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
  {
    id: 'callScreening',
    title: 'Call screening role',
    icon: PhoneCall,
    why: 'So Critical contacts ring and blocked numbers are rejected.',
    never: 'AURA never records calls or reads call content.',
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
  {
    id: 'notifications',
    title: 'Notification access',
    icon: BellRing,
    why: 'To hold notifications during focus and give you a digest.',
    never: 'Notification text stays on your phone unless you choose a server summary, and the Privacy Center shows it.',
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
  {
    id: 'dnd',
    title: 'Do Not Disturb access',
    icon: MoonStar,
    why: 'So modes like Sleep and Office can silence your phone.',
    never: 'AURA changes Do Not Disturb only when a mode you chose asks it to.',
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
  {
    id: 'calendar',
    title: 'Calendar (read)',
    icon: CalendarDays,
    why: 'For automatic meeting silence and your morning briefing.',
    never: 'AURA never changes or deletes your events.',
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
  {
    id: 'postNotifications',
    title: 'Notifications',
    icon: Bell,
    why: 'For reminders and your briefing.',
    never: 'AURA uses notifications only for reminders and your briefing.',
    howToTurnOff: 'Turn it off anytime in Me → Permissions or in Android Settings.',
    required: false,
  },
] satisfies {
  id: string;
  title: string;
  icon: LucideIcon;
  why: string;
  never: string;
  howToTurnOff: string;
  required: boolean;
}[];

export type PermissionStepId = (typeof PERMISSION_STEPS)[number]['id'];
export type AuraPermissionStatus = 'allowed' | 'skipped';
export type AuraPermissionStatuses = Partial<Record<PermissionStepId, AuraPermissionStatus>>;

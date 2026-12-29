import MessageCircle from "kubai-icons-react/line/icons/message-circle";
import Bell from "kubai-icons-react/line/icons/bell";
import BookOpen from "kubai-icons-react/line/icons/book-open";
import ChartPie from "kubai-icons-react/line/icons/chart-pie";
import History from "kubai-icons-react/line/icons/history";
import MoreHorizontal from "kubai-icons-react/line/icons/more-horizontal";
import ArrowUp from "kubai-icons-react/line/icons/arrow-up";
import AtSign from "kubai-icons-react/line/icons/at-sign";
import Copy from "kubai-icons-react/line/icons/copy";
import Pencil from "kubai-icons-react/line/icons/pencil";
import Reply from "kubai-icons-react/line/icons/reply";
import Pin from "kubai-icons-react/line/icons/pin";
import Archive from "kubai-icons-react/line/icons/archive";
import Trash from "kubai-icons-react/line/icons/trash";
import Minus from "kubai-icons-react/line/icons/minus";
import Settings from "kubai-icons-react/line/icons/settings";
import LogOut from "kubai-icons-react/line/icons/log-out";
import ChevronDown from "kubai-icons-react/line/icons/chevron-down";
import Check from "kubai-icons-react/line/icons/check";
import ArrowUpRight from "kubai-icons-react/line/icons/arrow-up-right";
import Fullscreen from "kubai-icons-react/line/icons/fullscreen";
import Sliders from "kubai-icons-react/line/icons/sliders";
import ArrowLeft from "kubai-icons-react/line/icons/arrow-left";
import ArrowRight from "kubai-icons-react/line/icons/arrow-right";
import Calendar from "kubai-icons-react/line/icons/calendar";
import Database from "kubai-icons-react/line/icons/database";
import Eye from "kubai-icons-react/line/icons/eye";
import EyeOff from "kubai-icons-react/line/icons/eye-off";
import Key from "kubai-icons-react/line/icons/key";
import LayoutGrid from "kubai-icons-react/line/icons/layout-grid";
import List from "kubai-icons-react/line/icons/list";
import Lock from "kubai-icons-react/line/icons/lock";
import Monitor from "kubai-icons-react/line/icons/monitor";
import Server from "kubai-icons-react/line/icons/server";
import Moon from "kubai-icons-react/line/icons/moon";
import Plus from "kubai-icons-react/line/icons/plus";
import Search from "kubai-icons-react/line/icons/search";
import Shield from "kubai-icons-react/line/icons/shield";
import Sun from "kubai-icons-react/line/icons/sun";
import Sync from "kubai-icons-react/line/icons/sync";
import TrendingUp from "kubai-icons-react/line/icons/trending-up";
import Upload from "kubai-icons-react/line/icons/upload";
import Wallet from "kubai-icons-react/line/icons/wallet";
import X from "kubai-icons-react/line/icons/x";

import Card from "kubai-icons-react/line/icons/credit-card";
import Plugin from "kubai-icons-react/line/icons/puzzle";

const icons = {
  assistant: MessageCircle,
  history: History,
  bell: Bell,
  book: BookOpen,
  position: ChartPie,
  more: MoreHorizontal,
  "arrow-up": ArrowUp,
  at: AtSign,
  copy: Copy,
  edit: Pencil,
  reply: Reply,
  pin: Pin,
  archive: Archive,
  trash: Trash,
  minus: Minus,
  settings: Settings,
  logout: LogOut,
  chevron: ChevronDown,
  check: Check,
  "arrow-up-right": ArrowUpRight,
  fullscreen: Fullscreen,
  sliders: Sliders,
  card: Card,
  plugin: Plugin,

  overview: LayoutGrid,
  holdings: Wallet,
  performance: TrendingUp,
  security: Shield,
  refresh: Sync,
  plus: Plus,
  close: X,
  database: Database,
  "arrow-left": ArrowLeft,
  "arrow-right": ArrowRight,
  search: Search,
  calendar: Calendar,
  list: List,
  eye: Eye,
  "eye-off": EyeOff,
  key: Key,
  lock: Lock,
  sun: Sun,
  moon: Moon,
  computer: Monitor,
  server: Server,
  upload: Upload,
};

export type VibeIconName = keyof typeof icons;

export function VibeIcon({ name, className = "", still = false }: {
  name: VibeIconName;
  className?: string;
  still?: boolean;
}) {
  const Icon = icons[name];
  return (
    <Icon className={`vibe-icon ${className}`} focusable="false" strokeWidth={1.5}
      trigger={still ? "none" : "parent"} />
  );
}

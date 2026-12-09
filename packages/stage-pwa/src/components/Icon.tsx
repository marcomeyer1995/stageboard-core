import {
  AudioLines,
  Box,
  Cpu,
  Drum,
  Ear,
  Headphones,
  KeyboardMusic,
  Laptop,
  Lightbulb,
  Megaphone,
  Mic,
  MicVocal,
  Radio,
  RadioReceiver,
  Rows4,
  SlidersVertical,
  Speaker,
  Tablet,
  User,
  Users,
  Volume2,
  ArrowDownToLine,
  ArrowLeft,
  BrushCleaning,
  CircleCheck,
  CircleMinus,
  CircleX,
  ChevronsDown,
  ChevronsUp,
  Copy,
  CopyPlus,
  Download,
  FilePen,
  Guitar,
  Hand,
  Heading,
  Keyboard,
  KeyRound,
  ListMinus,
  ListPlus,
  ListStart,
  Merge,
  MessageSquare,
  Pilcrow,
  Pin,
  PinOff,
  Pointer,
  Replace,
  ScanSearch,
  Settings2,
  ShieldCheck,
  Timer,
  UserPlus,
  UserCog,
  WandSparkles,
  Repeat,
  ArrowRight,
  ArrowUpDown,
  AudioWaveform,
  Ban,
  Camera,
  Plus,
  Pencil,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleArrowUp,
  Cloud,
  Star,
  Crown,
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  FileText,
  Eye,
  Trash2,
  Split,
  SlidersHorizontal,
  EyeOff,
  Grip,
  Minus,
  LayoutDashboard,
  Info,
  Library,
  ListMusic,
  Redo2,
  Undo2,
  Settings,
  Scan,
  Lock,
  LockOpen,
  Maximize2,
  Menu,
  Minimize2,
  NotebookPen,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Square,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react'

/**
 * One line-icon set for the whole app (#379) instead of emoji and Unicode symbols, which rendered
 * differently per device (colour emoji on Android), ignored the theme colour and sat off the text
 * baseline. Named by meaning, not by shape, so the same action always gets the same icon.
 * lucide-react is tree-shaken and bundled, so it works offline like the rest of the UI.
 */
export const ICONS = {
  menu: Menu,
  /** Bento menu (nine dots): pick and manage dashboards (docs/15 D8). */
  dashboards: Grip,
  /** The three views in the ☰ drawer. */
  boards: LayoutDashboard,
  library: Library,
  system: Settings,
  master: Crown,
  locked: Lock,
  unlocked: LockOpen,
  close: X,
  check: Check,
  warning: TriangleAlert,
  syncing: RefreshCw,
  cloud: Cloud,
  rating: Star,
  retry: RotateCw,
  reset: RotateCcw,
  play: Play,
  pause: Pause,
  stop: Square,
  up: ChevronUp,
  down: ChevronDown,
  expand: ChevronRight,
  collapse: ChevronDown,
  previous: ChevronLeft,
  next: ChevronRight,
  back: ArrowLeft,
  forward: ArrowRight,
  external: ExternalLink,
  eye: Eye,
  eyeOff: EyeOff,
  sort: ArrowUpDown,
  fullscreen: Maximize2,
  exitFullscreen: Minimize2,
  /** Show the whole map again (stage map, #865). */
  fitAll: Scan,
  more: Ellipsis,
  moreVertical: EllipsisVertical,
  blocked: Ban,
  note: NotebookPen,
  camera: Camera,
  add: Plus,
  /** Steppers (− / +), unlike "add" a new entry. */
  decrease: Minus,
  increase: Plus,
  edit: Pencil,
  /** Make a setlist the active one / stop it being active (2026-10-30: not the power symbol). */
  activate: CircleCheck,
  deactivate: CircleX,
  // Menu actions (docs/15 D12, 2026-10-30) - one icon per action, the same in every menu.
  duplicate: Copy,
  ownCopy: CopyPlus,
  /** Out of a list - the thing itself stays (unlike "delete"). */
  remove: CircleMinus,
  rename: FilePen,
  listAdd: ListPlus,
  listRemove: ListMinus,
  pin: Pin,
  unpin: PinOff,
  playNext: ListStart,
  textTools: WandSparkles,
  invisibles: Pilcrow,
  import: Download,
  /** An add-on update (#834). */
  update: CircleArrowUp,
  tapSync: Pointer,
  transpose: ArrowUpDown,
  merge: Merge,
  cleanup: BrushCleaning,
  replace: Replace,
  comment: MessageSquare,
  tab: Guitar,
  heading: Heading,
  analyse: ScanSearch,
  tempoDouble: ChevronsUp,
  tempoHalf: ChevronsDown,
  makeDefault: Star,
  latency: Timer,
  setup: Settings2,
  keys: Keyboard,
  allow: ShieldCheck,
  pinCode: KeyRound,
  invite: UserPlus,
  roles: UserCog,
  delete: Trash2,
  // Spuren trennen (#9): one track forking into several (Marco, 2026-10-20).
  split: Split,
  /** A section repeated in the show (#479). */
  repeat: Repeat,
  /** Phone headers, where the word doesn't fit (#603): Speichern, and the editor's Text / Timeline view. */
  save: Save,
  text: FileText,
  timeline: AudioWaveform,
  details: SlidersHorizontal,
  /** An explanation behind it (docs/15 D12). */
  info: Info,
  undo: Undo2,
  redo: Redo2,
  /** Song is in the active setlist - a quiet marker in the song list (2026-10-20). */
  setlist: ListMusic,
  // Transition kinds between two setlist entries (#873, Marco 2026-11-14): a hand for "by hand",
  // an arrow onto a bar for "readied and stopped there", two chevrons for "straight through",
  // and a stopwatch for the pause before the next entry.
  transitionManual: Hand,
  transitionNextReady: ArrowDownToLine,
  transitionSeamless: ChevronsDown,
  transitionDelayed: Timer,
  // Kinds of equipment on the stage map (#749).
  eqTablet: Tablet,
  eqComputer: Laptop,
  eqMixer: SlidersVertical,
  eqInterface: AudioLines,
  eqMidiDevice: KeyboardMusic,
  eqController: Keyboard,
  eqModeller: Cpu,
  eqIemSender: Radio,
  eqIemReceiver: Ear,
  eqMicSender: MicVocal,
  eqMicReceiver: RadioReceiver,
  eqDiBox: Box,
  eqStagebox: Rows4,
  eqHeadphoneAmp: Headphones,
  eqAmp: Speaker,
  eqMicrophone: Mic,
  eqInstrument: Guitar,
  eqDrums: Drum,
  eqWedge: Volume2,
  eqPa: Megaphone,
  eqLight: Lightbulb,
  eqPerson: User,
  eqHall: Users,
} satisfies Record<string, LucideIcon>

export type IconName = keyof typeof ICONS

/** Whether a name an add-on gave is an icon StageBoard has. */
export const isIcon = (name: string): name is IconName => Object.prototype.hasOwnProperty.call(ICONS, name)

interface IconProps {
  /** Solid shape - for transport states (■ ▶ ❚❚), which read as states, not outlines like a checkbox. */
  filled?: boolean
  name: IconName
  /** CSS size; defaults to the surrounding font size so the icon scales with its label. */
  size?: string
  className?: string
  /** Set only when the icon stands alone and its parent has no accessible name. */
  label?: string
}

export function Icon({ name, size = '1.1em', className = '', label, filled = false }: IconProps) {
  const Glyph = ICONS[name]
  return (
    <Glyph
      width={size}
      height={size}
      strokeWidth={2.25}
      fill={filled ? 'currentColor' : 'none'}
      className={`inline-block flex-shrink-0 align-[-0.15em] ${className}`}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      focusable="false"
    />
  )
}

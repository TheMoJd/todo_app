/**
 * Polaria Tasks — Todo app mono-fichier
 * ---------------------------------------
 * Structure (dans l'ordre) :
 *   1. Types & constantes
 *   2. Utils (dates, parsing, storage, id)
 *   3. Seed data
 *   4. Hook principal useTaskStore
 *   5. Composants UI atomiques (Badge, Pill...)
 *   6. QuickCapture
 *   7. Sidebar / Header
 *   8. Vues : Today, Kanban, Agenda, Stats
 *   9. TaskEditor (modale)
 *  10. CommandPalette (Ctrl+K)
 *  11. App (racine)
 *
 * Persistence : localStorage (clé `polaria.tasks.v1`).
 * Drag & drop : @dnd-kit/core — une colonne = une dropzone, une carte = un draggable.
 */

import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  ChangeEvent,
  FormEvent,
  KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/* ══════════════════════════════════════════════════════════════════════════
 * 1. TYPES & CONSTANTES
 * ════════════════════════════════════════════════════════════════════════ */

type Priority = 'urgent' | 'important' | 'normal';
type TaskType = 'dev' | 'formation' | 'cadrage' | 'admin' | 'learning';
type Status = 'todo' | 'doing' | 'waiting' | 'done';

interface Project {
  id: string;
  name: string;
  color: string; // clé de PROJECT_COLORS
}

interface Task {
  id: string;
  title: string;
  notes?: string;
  projectId: string;
  type: TaskType;
  priority: Priority;
  status: Status;
  /** Date d'échéance — format ISO YYYY-MM-DD (jour uniquement). */
  dueDate?: string;
  /** Date planifiée dans la semaine (vue agenda). */
  scheduledDate?: string;
  createdAt: string; // ISO complet
  completedAt?: string; // ISO complet
}

type View = 'today' | 'kanban' | 'agenda' | 'stats' | { projectId: string };

const STATUS_LABELS: Record<Status, string> = {
  todo: 'À faire',
  doing: 'En cours',
  waiting: 'En attente',
  done: 'Terminé',
};

const STATUSES: Status[] = ['todo', 'doing', 'waiting', 'done'];

const TYPE_META: Record<TaskType, { label: string; icon: string }> = {
  dev: { label: 'Dev', icon: '🔧' },
  formation: { label: 'Formation', icon: '🎓' },
  cadrage: { label: 'Cadrage', icon: '📋' },
  admin: { label: 'Admin', icon: '📨' },
  learning: { label: 'Learning', icon: '📚' },
};

const PRIORITY_META: Record<Priority, { label: string; dot: string; weight: number }> = {
  urgent: { label: 'Urgent', dot: '🔴', weight: 0 },
  important: { label: 'Important', dot: '🟡', weight: 1 },
  normal: { label: 'Normal', dot: '🟢', weight: 2 },
};

/** Palette de couleurs projet. Le `dot` est utilisé pour l'indicateur rond, le
 *  `chip` pour les badges (fond + texte). Compatible dark mode. */
const PROJECT_COLORS: Record<string, { dot: string; chip: string }> = {
  gold: { dot: 'bg-polaria-gold', chip: 'bg-polaria-gold/15 text-polaria-gold' },
  navy: { dot: 'bg-polaria-navy', chip: 'bg-polaria-navy/20 text-sky-300' },
  violet: { dot: 'bg-violet-500', chip: 'bg-violet-500/15 text-violet-400' },
  emerald: { dot: 'bg-emerald-500', chip: 'bg-emerald-500/15 text-emerald-400' },
  cyan: { dot: 'bg-cyan-500', chip: 'bg-cyan-500/15 text-cyan-400' },
  rose: { dot: 'bg-rose-500', chip: 'bg-rose-500/15 text-rose-400' },
  orange: { dot: 'bg-orange-500', chip: 'bg-orange-500/15 text-orange-400' },
  slate: { dot: 'bg-slate-500', chip: 'bg-slate-500/15 text-slate-400' },
};

const STORAGE_KEY = 'polaria.tasks.v1';
const THEME_KEY = 'polaria.theme';

/* ══════════════════════════════════════════════════════════════════════════
 * 2. UTILS
 * ════════════════════════════════════════════════════════════════════════ */

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** Retourne une date ISO jour (YYYY-MM-DD) sans timezone shenanigans. */
const toDayISO = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const todayISO = () => toDayISO(new Date());

/** Ajoute `n` jours à une date ISO jour et retourne la nouvelle ISO jour. */
const addDays = (iso: string, n: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return toDayISO(dt);
};

/** Début de semaine (lundi) pour une date donnée. */
const startOfWeek = (d: Date): Date => {
  const copy = new Date(d);
  const day = (copy.getDay() + 6) % 7; // lundi = 0
  copy.setHours(0, 0, 0, 0);
  copy.setDate(copy.getDate() - day);
  return copy;
};

const FR_DAYS_LONG = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const FR_DAYS_SHORT = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];

/** Formate une date ISO jour en libellé humain (« aujourd'hui », « demain »,
 *  « lun. 15 avr. »). Utilisé pour les badges d'échéance. */
const formatDue = (iso: string): string => {
  const today = todayISO();
  if (iso === today) return "aujourd'hui";
  if (iso === addDays(today, 1)) return 'demain';
  if (iso === addDays(today, -1)) return 'hier';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const diff = Math.round((dt.getTime() - new Date(today).getTime()) / 86_400_000);
  const monthShort = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
  const label = `${FR_DAYS_SHORT[(dt.getDay() + 6) % 7]}. ${d} ${monthShort[m - 1]}`;
  return Math.abs(diff) < 7 ? label : `${label} ${y}`;
};

/** Calcule l'état visuel d'une échéance : overdue, today, soon, upcoming. */
const dueState = (iso?: string): 'none' | 'overdue' | 'today' | 'soon' | 'upcoming' => {
  if (!iso) return 'none';
  const t = todayISO();
  if (iso < t) return 'overdue';
  if (iso === t) return 'today';
  if (iso <= addDays(t, 3)) return 'soon';
  return 'upcoming';
};

/** Storage helpers — tolérants aux erreurs de parsing. */
const loadState = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const saveState = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota dépassé — on ignore silencieusement */
  }
};

/* ── Parsing Quick Capture ───────────────────────────────────────────────
 * Syntaxe supportée dans le champ d'ajout rapide :
 *   "Relancer Lamine #bspe 🔴 @demain :admin"
 *
 *   #slug        → projet (match fuzzy sur nom sans espaces, insensible à la casse)
 *   🔴 / !u      → urgent
 *   🟡 / !i      → important
 *   🟢 / !n      → normal  (défaut)
 *   @today       → aujourd'hui
 *   @demain      → demain
 *   @lundi…      → prochain jour de la semaine
 *   @YYYY-MM-DD  → date explicite
 *   :dev / :formation / :cadrage / :admin / :learning → type
 * ----------------------------------------------------------------------*/
interface ParsedQuick {
  title: string;
  projectId?: string;
  priority?: Priority;
  type?: TaskType;
  dueDate?: string;
}

const parseQuickCapture = (raw: string, projects: Project[]): ParsedQuick => {
  const out: ParsedQuick = { title: raw };
  let s = raw;

  // Priority (emoji)
  if (s.includes('🔴')) out.priority = 'urgent';
  else if (s.includes('🟡')) out.priority = 'important';
  else if (s.includes('🟢')) out.priority = 'normal';
  s = s.replace(/[🔴🟡🟢]/g, '');

  // Priority (!u !i !n)
  s = s.replace(/!(urgent|u|imp|important|i|normal|n)\b/gi, (_m, g) => {
    const k = g.toLowerCase();
    if (k.startsWith('u')) out.priority = 'urgent';
    else if (k.startsWith('i')) out.priority = 'important';
    else out.priority = 'normal';
    return '';
  });

  // Type (:xxx)
  s = s.replace(/:(dev|formation|cadrage|admin|learning)\b/gi, (_m, g) => {
    out.type = g.toLowerCase() as TaskType;
    return '';
  });

  // Date (@token)
  s = s.replace(/@([\wéèà-]+|\d{4}-\d{2}-\d{2})/gi, (_m, g) => {
    const tok = g.toLowerCase();
    if (/^\d{4}-\d{2}-\d{2}$/.test(tok)) out.dueDate = tok;
    else if (tok === 'today' || tok === "aujourd'hui" || tok === 'aujourdhui') out.dueDate = todayISO();
    else if (tok === 'tomorrow' || tok === 'demain') out.dueDate = addDays(todayISO(), 1);
    else {
      const idx = FR_DAYS_LONG.indexOf(tok);
      if (idx >= 0) {
        const today = new Date();
        const currentIdx = (today.getDay() + 6) % 7;
        const delta = ((idx - currentIdx + 7) % 7) || 7; // prochain jour (jamais aujourd'hui)
        out.dueDate = addDays(todayISO(), delta);
      }
    }
    return '';
  });

  // Project (#slug) — on cherche par concat nom lowercased sans espaces/accents
  s = s.replace(/#([\wéèà-]+)/gi, (_m, g) => {
    const slug = normalize(g);
    const match = projects.find((p) => normalize(p.name).includes(slug));
    if (match) out.projectId = match.id;
    return '';
  });

  out.title = s.replace(/\s{2,}/g, ' ').trim();
  return out;
};

const normalize = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '');

/* ══════════════════════════════════════════════════════════════════════════
 * 3. SEED DATA — projets & tâches exemples
 * ════════════════════════════════════════════════════════════════════════ */

const seed = (): { projects: Project[]; tasks: Task[] } => {
  const projects: Project[] = [
    { id: 'p-theatre', name: 'Théâtre IA', color: 'gold' },
    { id: 'p-form16', name: 'Formation 16 avril', color: 'violet' },
    { id: 'p-bspe', name: 'BSPE POC', color: 'emerald' },
    { id: 'p-edc', name: 'EDC', color: 'cyan' },
    { id: 'p-oc', name: 'OpenClassrooms', color: 'rose' },
    { id: 'p-polaria', name: 'Polaria interne', color: 'navy' },
  ];

  const t = todayISO();
  const tomorrow = addDays(t, 1);
  const inTwo = addDays(t, 2);
  const nextWeek = addDays(t, 6);
  const now = new Date().toISOString();

  const tasks: Task[] = [
    // Théâtre IA
    {
      id: uid(),
      title: 'Finaliser CdC Hub Culture IA v5',
      projectId: 'p-theatre',
      type: 'cadrage',
      priority: 'urgent',
      status: 'doing',
      dueDate: tomorrow,
      createdAt: now,
    },
    {
      id: uid(),
      title: 'Préparer réunion Arnaud Anchelergue',
      projectId: 'p-theatre',
      type: 'cadrage',
      priority: 'important',
      status: 'todo',
      dueDate: inTwo,
      createdAt: now,
    },
    {
      id: uid(),
      title: 'Analyser retours Stéphane Knecht sur expériences',
      projectId: 'p-theatre',
      type: 'cadrage',
      priority: 'normal',
      status: 'waiting',
      notes: 'En attente de sa note de synthèse par mail.',
      createdAt: now,
    },
    // Formation 16 avril
    {
      id: uid(),
      title: 'Préparer démo Claude Code (effet wow)',
      projectId: 'p-form16',
      type: 'formation',
      priority: 'urgent',
      status: 'doing',
      dueDate: t,
      createdAt: now,
    },
    {
      id: uid(),
      title: 'Tester Routines en live',
      projectId: 'p-form16',
      type: 'formation',
      priority: 'important',
      status: 'todo',
      dueDate: t,
      createdAt: now,
    },
    {
      id: uid(),
      title: 'Finaliser doc ateliers sur mesure',
      projectId: 'p-form16',
      type: 'formation',
      priority: 'important',
      status: 'todo',
      dueDate: tomorrow,
      createdAt: now,
    },
    // BSPE POC
    {
      id: uid(),
      title: 'Relancer Lamine pour exports CSV',
      projectId: 'p-bspe',
      type: 'admin',
      priority: 'urgent',
      status: 'waiting',
      notes: 'Relance envoyée lundi, pas de réponse.',
      dueDate: t,
      createdAt: now,
    },
    {
      id: uid(),
      title: 'Concevoir architecture agent planification',
      projectId: 'p-bspe',
      type: 'dev',
      priority: 'important',
      status: 'todo',
      dueDate: nextWeek,
      createdAt: now,
    },
    // EDC
    {
      id: uid(),
      title: 'Préparer formation Claude Code demi-journée',
      projectId: 'p-edc',
      type: 'formation',
      priority: 'important',
      status: 'todo',
      dueDate: addDays(t, 10),
      createdAt: now,
    },
    {
      id: uid(),
      title: 'Suivi formation n8n avec Fabrice',
      projectId: 'p-edc',
      type: 'formation',
      priority: 'normal',
      status: 'doing',
      createdAt: now,
    },
    // OpenClassrooms
    {
      id: uid(),
      title: 'Rendre livrable projet en cours',
      projectId: 'p-oc',
      type: 'learning',
      priority: 'urgent',
      status: 'todo',
      dueDate: addDays(t, 3),
      createdAt: now,
    },
    // Polaria interne
    {
      id: uid(),
      title: 'Sync équipe hebdo',
      projectId: 'p-polaria',
      type: 'admin',
      priority: 'normal',
      status: 'todo',
      dueDate: addDays(t, (8 - new Date().getDay()) % 7 || 7),
      createdAt: now,
    },
    {
      id: uid(),
      title: 'Mettre à jour Skills PAI',
      projectId: 'p-polaria',
      type: 'dev',
      priority: 'important',
      status: 'todo',
      createdAt: now,
    },
  ];

  return { projects, tasks };
};

/* ══════════════════════════════════════════════════════════════════════════
 * 4. HOOK PRINCIPAL useTaskStore — source de vérité + persistence
 * ════════════════════════════════════════════════════════════════════════ */

interface StoreState {
  projects: Project[];
  tasks: Task[];
}

const useTaskStore = () => {
  const [state, setState] = useState<StoreState>(() => loadState<StoreState>(STORAGE_KEY, seed()));

  // Persiste à chaque changement — localStorage est synchrone et rapide.
  useEffect(() => {
    saveState(STORAGE_KEY, state);
  }, [state]);

  const addTask = (partial: Partial<Task> & { title: string; projectId: string }): Task => {
    const task: Task = {
      id: uid(),
      title: partial.title,
      notes: partial.notes,
      projectId: partial.projectId,
      type: partial.type ?? 'cadrage',
      priority: partial.priority ?? 'normal',
      status: partial.status ?? 'todo',
      dueDate: partial.dueDate,
      scheduledDate: partial.scheduledDate,
      createdAt: new Date().toISOString(),
    };
    setState((s) => ({ ...s, tasks: [task, ...s.tasks] }));
    return task;
  };

  const updateTask = (id: string, patch: Partial<Task>): void => {
    setState((s) => ({
      ...s,
      tasks: s.tasks.map((t) => {
        if (t.id !== id) return t;
        const next = { ...t, ...patch };
        // Marque completedAt automatiquement quand on bascule en done.
        if (patch.status === 'done' && t.status !== 'done') {
          next.completedAt = new Date().toISOString();
        } else if (patch.status && patch.status !== 'done') {
          next.completedAt = undefined;
        }
        return next;
      }),
    }));
  };

  const removeTask = (id: string): void => {
    setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
  };

  const addProject = (name: string, color: string): Project => {
    const project: Project = { id: uid(), name, color };
    setState((s) => ({ ...s, projects: [...s.projects, project] }));
    return project;
  };

  const removeProject = (id: string): void => {
    setState((s) => ({
      projects: s.projects.filter((p) => p.id !== id),
      tasks: s.tasks.filter((t) => t.projectId !== id),
    }));
  };

  const projectById = (id: string) => state.projects.find((p) => p.id === id);

  return { ...state, addTask, updateTask, removeTask, addProject, removeProject, projectById };
};

/* ══════════════════════════════════════════════════════════════════════════
 * 5. COMPOSANTS UI ATOMIQUES
 * ════════════════════════════════════════════════════════════════════════ */

const cx = (...parts: Array<string | false | null | undefined>): string =>
  parts.filter(Boolean).join(' ');

const ProjectDot = ({ color, size = 'sm' }: { color: string; size?: 'sm' | 'md' }) => (
  <span
    className={cx(
      'inline-block rounded-full shrink-0',
      PROJECT_COLORS[color]?.dot ?? 'bg-slate-400',
      size === 'sm' ? 'w-2 h-2' : 'w-2.5 h-2.5',
    )}
  />
);

const ProjectChip = ({ project }: { project: Project }) => (
  <span
    className={cx(
      'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium',
      PROJECT_COLORS[project.color]?.chip ?? 'bg-slate-500/15 text-slate-400',
    )}
  >
    <ProjectDot color={project.color} />
    {project.name}
  </span>
);

const TypeBadge = ({ type }: { type: TaskType }) => {
  const meta = TYPE_META[type];
  return (
    <span className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)]">
      <span>{meta.icon}</span>
      <span>{meta.label}</span>
    </span>
  );
};

const DueBadge = ({ iso }: { iso?: string }) => {
  if (!iso) return null;
  const state = dueState(iso);
  const color =
    state === 'overdue'
      ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
      : state === 'today'
      ? 'bg-orange-500/15 text-orange-400 border-orange-500/30'
      : state === 'soon'
      ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
      : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
  return (
    <span className={cx('text-xs px-1.5 py-0.5 rounded border', color)}>
      {state === 'overdue' && '⏰ '}
      {formatDue(iso)}
    </span>
  );
};

/* ══════════════════════════════════════════════════════════════════════════
 * 6. QUICK CAPTURE — barre d'ajout rapide
 * ════════════════════════════════════════════════════════════════════════ */

interface QuickCaptureProps {
  projects: Project[];
  defaultProjectId?: string;
  onAdd: (input: ParsedQuick) => void;
  inputRef: React.RefObject<HTMLInputElement>;
}

const QuickCapture = ({ projects, defaultProjectId, onAdd, inputRef }: QuickCaptureProps) => {
  const [value, setValue] = useState('');
  const preview = useMemo(() => (value ? parseQuickCapture(value, projects) : null), [value, projects]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseQuickCapture(value, projects);
    if (!parsed.title.trim()) return;
    if (!parsed.projectId) parsed.projectId = defaultProjectId ?? projects[0]?.id;
    onAdd(parsed);
    setValue('');
  };

  return (
    <form onSubmit={submit} className="relative flex-1 max-w-2xl">
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--bg-elev)] border border-[var(--border)] focus-within:border-polaria-gold/50 transition">
        <span className="text-[var(--fg-muted)] text-sm">+</span>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Ajouter une tâche — ex: Relancer Lamine #bspe 🔴 @demain :admin"
          className="flex-1 bg-transparent outline-none text-sm placeholder:text-[var(--fg-muted)]/70"
        />
        <kbd className="hidden md:inline text-[10px] text-[var(--fg-muted)] px-1.5 py-0.5 rounded border border-[var(--border)]">
          /
        </kbd>
      </div>
      {/* Prévisu en direct des tokens détectés — pédagogique et rassurant */}
      {preview && (preview.projectId || preview.priority || preview.type || preview.dueDate) && (
        <div className="absolute left-0 right-0 mt-1 flex flex-wrap gap-1.5 px-3 text-xs">
          {preview.projectId && (
            <span className="text-[var(--fg-muted)]">
              projet:{' '}
              <span className="text-[var(--fg)]">
                {projects.find((p) => p.id === preview.projectId)?.name}
              </span>
            </span>
          )}
          {preview.priority && (
            <span className="text-[var(--fg-muted)]">
              priorité: <span className="text-[var(--fg)]">{PRIORITY_META[preview.priority].label}</span>
            </span>
          )}
          {preview.type && (
            <span className="text-[var(--fg-muted)]">
              type: <span className="text-[var(--fg)]">{TYPE_META[preview.type].label}</span>
            </span>
          )}
          {preview.dueDate && (
            <span className="text-[var(--fg-muted)]">
              échéance: <span className="text-[var(--fg)]">{formatDue(preview.dueDate)}</span>
            </span>
          )}
        </div>
      )}
    </form>
  );
};

/* ══════════════════════════════════════════════════════════════════════════
 * 7. SIDEBAR & HEADER
 * ════════════════════════════════════════════════════════════════════════ */

interface SidebarProps {
  projects: Project[];
  tasks: Task[];
  view: View;
  onSelect: (v: View) => void;
  onAddProject: (name: string, color: string) => void;
  onRemoveProject: (id: string) => void;
}

const Sidebar = ({ projects, tasks, view, onSelect, onAddProject, onRemoveProject }: SidebarProps) => {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('slate');

  const counts = useMemo(() => {
    const byProject = new Map<string, number>();
    let today = 0;
    const todayISOv = todayISO();
    for (const t of tasks) {
      if (t.status === 'done') continue;
      byProject.set(t.projectId, (byProject.get(t.projectId) ?? 0) + 1);
      if (t.dueDate && t.dueDate <= todayISOv) today += 1;
    }
    return { byProject, today };
  }, [tasks]);

  const isProjectView = typeof view === 'object';
  const activeProjectId = isProjectView ? (view as { projectId: string }).projectId : null;

  const NavItem = ({
    active,
    onClick,
    icon,
    label,
    count,
  }: {
    active: boolean;
    onClick: () => void;
    icon: string;
    label: string;
    count?: number;
  }) => (
    <button
      onClick={onClick}
      className={cx(
        'w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-sm transition text-left',
        active
          ? 'bg-polaria-gold/10 text-polaria-gold'
          : 'text-[var(--fg)] hover:bg-[var(--bg-muted)]',
      )}
    >
      <span className="w-4 text-center">{icon}</span>
      <span className="flex-1">{label}</span>
      {count != null && count > 0 && (
        <span className="text-xs text-[var(--fg-muted)]">{count}</span>
      )}
    </button>
  );

  return (
    <aside className="w-60 shrink-0 border-r border-[var(--border)] bg-[var(--bg-elev)] flex flex-col">
      <div className="px-4 py-4 border-b border-[var(--border)]">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-md bg-polaria-navy flex items-center justify-center">
            <span className="text-polaria-gold font-bold text-sm">P</span>
          </div>
          <div>
            <div className="text-sm font-semibold leading-tight">Polaria</div>
            <div className="text-[10px] text-[var(--fg-muted)] leading-tight">Tasks</div>
          </div>
        </div>
      </div>

      <div className="px-2 py-3 flex flex-col gap-0.5">
        <NavItem
          active={view === 'today'}
          onClick={() => onSelect('today')}
          icon="☀"
          label="Aujourd'hui"
          count={counts.today}
        />
        <NavItem
          active={view === 'kanban'}
          onClick={() => onSelect('kanban')}
          icon="▦"
          label="Kanban"
        />
        <NavItem
          active={view === 'agenda'}
          onClick={() => onSelect('agenda')}
          icon="▤"
          label="Agenda"
        />
        <NavItem
          active={view === 'stats'}
          onClick={() => onSelect('stats')}
          icon="◴"
          label="Statistiques"
        />
      </div>

      <div className="px-3 pt-2 pb-1 flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wider text-[var(--fg-muted)]">Projets</span>
        <button
          onClick={() => setAdding((v) => !v)}
          className="text-[var(--fg-muted)] hover:text-polaria-gold text-sm leading-none"
          title="Nouveau projet"
        >
          +
        </button>
      </div>

      {adding && (
        <div className="px-3 pb-2 flex flex-col gap-1 animate-in">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nom du projet"
            className="px-2 py-1 text-sm bg-[var(--bg)] border border-[var(--border)] rounded"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) {
                onAddProject(name.trim(), color);
                setName('');
                setAdding(false);
              }
              if (e.key === 'Escape') setAdding(false);
            }}
          />
          <div className="flex flex-wrap gap-1">
            {Object.keys(PROJECT_COLORS).map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                className={cx(
                  'w-5 h-5 rounded-full border-2',
                  PROJECT_COLORS[c].dot,
                  color === c ? 'border-polaria-gold' : 'border-transparent',
                )}
                title={c}
              />
            ))}
          </div>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto nice-scroll px-2 pb-3 flex flex-col gap-0.5">
        {projects.map((p) => {
          const active = activeProjectId === p.id;
          return (
            <div key={p.id} className="group flex items-center">
              <button
                onClick={() => onSelect({ projectId: p.id })}
                className={cx(
                  'flex-1 flex items-center gap-2 px-3 py-1.5 rounded-md text-sm transition text-left',
                  active
                    ? 'bg-polaria-gold/10 text-polaria-gold'
                    : 'text-[var(--fg)] hover:bg-[var(--bg-muted)]',
                )}
              >
                <ProjectDot color={p.color} />
                <span className="flex-1 truncate">{p.name}</span>
                <span className="text-xs text-[var(--fg-muted)]">
                  {counts.byProject.get(p.id) ?? 0}
                </span>
              </button>
              <button
                onClick={() => {
                  if (confirm(`Supprimer le projet "${p.name}" et toutes ses tâches ?`)) {
                    onRemoveProject(p.id);
                    if (active) onSelect('kanban');
                  }
                }}
                className="opacity-0 group-hover:opacity-100 transition px-1 text-xs text-[var(--fg-muted)] hover:text-rose-400"
                title="Supprimer"
              >
                ×
              </button>
            </div>
          );
        })}
      </nav>

      <div className="px-4 py-3 border-t border-[var(--border)] text-[10px] text-[var(--fg-muted)]">
        <kbd className="px-1 py-0.5 rounded border border-[var(--border)]">Ctrl</kbd>
        <span> + </span>
        <kbd className="px-1 py-0.5 rounded border border-[var(--border)]">K</kbd>
        <span> recherche · </span>
        <kbd className="px-1 py-0.5 rounded border border-[var(--border)]">/</kbd>
        <span> ajouter</span>
      </div>
    </aside>
  );
};

interface HeaderProps {
  title: string;
  subtitle?: string;
  quickCapture: React.ReactNode;
  onOpenSearch: () => void;
  onToggleTheme: () => void;
  theme: 'dark' | 'light';
  onExport: () => void;
  filterType: TaskType | 'all';
  onFilterType: (t: TaskType | 'all') => void;
  filterPriority: Priority | 'all';
  onFilterPriority: (p: Priority | 'all') => void;
}

const Header = ({
  title,
  subtitle,
  quickCapture,
  onOpenSearch,
  onToggleTheme,
  theme,
  onExport,
  filterType,
  onFilterType,
  filterPriority,
  onFilterPriority,
}: HeaderProps) => (
  <header className="border-b border-[var(--border)] bg-[var(--bg-elev)]">
    <div className="px-6 py-3 flex items-center gap-4">
      <div className="min-w-0">
        <h1 className="text-base font-semibold truncate">{title}</h1>
        {subtitle && <p className="text-xs text-[var(--fg-muted)] truncate">{subtitle}</p>}
      </div>
      <div className="flex-1 flex justify-center">{quickCapture}</div>
      <div className="flex items-center gap-1">
        <button
          onClick={onOpenSearch}
          className="px-2 py-1.5 text-sm text-[var(--fg-muted)] hover:text-[var(--fg)] rounded hover:bg-[var(--bg-muted)]"
          title="Rechercher (Ctrl+K)"
        >
          ⌕
        </button>
        <button
          onClick={onExport}
          className="px-2 py-1.5 text-sm text-[var(--fg-muted)] hover:text-[var(--fg)] rounded hover:bg-[var(--bg-muted)]"
          title="Exporter compte-rendu hebdo"
        >
          ↓
        </button>
        <button
          onClick={onToggleTheme}
          className="px-2 py-1.5 text-sm text-[var(--fg-muted)] hover:text-[var(--fg)] rounded hover:bg-[var(--bg-muted)]"
          title={theme === 'dark' ? 'Mode clair' : 'Mode sombre'}
        >
          {theme === 'dark' ? '☾' : '☀'}
        </button>
      </div>
    </div>

    {/* Barre de filtres : type + priorité */}
    <div className="px-6 pb-2 flex items-center gap-2 text-xs">
      <span className="text-[var(--fg-muted)]">Filtrer:</span>
      <select
        value={filterType}
        onChange={(e) => onFilterType(e.target.value as TaskType | 'all')}
        className="bg-[var(--bg)] border border-[var(--border)] rounded px-1.5 py-0.5"
      >
        <option value="all">tous types</option>
        {(Object.keys(TYPE_META) as TaskType[]).map((t) => (
          <option key={t} value={t}>
            {TYPE_META[t].icon} {TYPE_META[t].label}
          </option>
        ))}
      </select>
      <select
        value={filterPriority}
        onChange={(e) => onFilterPriority(e.target.value as Priority | 'all')}
        className="bg-[var(--bg)] border border-[var(--border)] rounded px-1.5 py-0.5"
      >
        <option value="all">toutes priorités</option>
        {(Object.keys(PRIORITY_META) as Priority[]).map((p) => (
          <option key={p} value={p}>
            {PRIORITY_META[p].dot} {PRIORITY_META[p].label}
          </option>
        ))}
      </select>
    </div>
  </header>
);

/* ══════════════════════════════════════════════════════════════════════════
 * CARTE DE TÂCHE — composant partagé entre toutes les vues
 * ════════════════════════════════════════════════════════════════════════ */

interface TaskCardProps {
  task: Task;
  project?: Project;
  draggable?: boolean;
  onOpen: () => void;
  onToggleDone: () => void;
  showProject?: boolean;
}

const TaskCard = ({ task, project, draggable, onOpen, onToggleDone, showProject = true }: TaskCardProps) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: task.id,
    disabled: !draggable,
  });

  return (
    <div
      ref={setNodeRef}
      {...(draggable ? attributes : {})}
      {...(draggable ? listeners : {})}
      className={cx(
        'group bg-[var(--bg-elev)] border border-[var(--border)] rounded-lg p-3 shadow-card',
        'hover:border-polaria-gold/40 transition cursor-pointer',
        isDragging && 'opacity-40',
      )}
      onClick={(e) => {
        // Évite d'ouvrir si on termine un drag
        if ((e.target as HTMLElement).closest('[data-stop-open]')) return;
        onOpen();
      }}
    >
      <div className="flex items-start gap-2">
        <button
          data-stop-open
          onClick={(e) => {
            e.stopPropagation();
            onToggleDone();
          }}
          className={cx(
            'mt-0.5 w-4 h-4 rounded border-2 shrink-0 flex items-center justify-center transition',
            task.status === 'done'
              ? 'bg-polaria-gold border-polaria-gold'
              : 'border-[var(--fg-muted)] hover:border-polaria-gold',
          )}
          title={task.status === 'done' ? 'Réouvrir' : 'Marquer terminée'}
        >
          {task.status === 'done' && <span className="text-[10px] text-polaria-navy">✓</span>}
        </button>
        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-1.5">
            <span className="text-xs" title={PRIORITY_META[task.priority].label}>
              {PRIORITY_META[task.priority].dot}
            </span>
            <p
              className={cx(
                'text-sm leading-snug flex-1',
                task.status === 'done' && 'line-through text-[var(--fg-muted)]',
              )}
            >
              {task.title}
            </p>
          </div>
          {task.notes && (
            <p className="mt-1 text-xs text-[var(--fg-muted)] line-clamp-2">{task.notes}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {showProject && project && <ProjectChip project={project} />}
            <TypeBadge type={task.type} />
            <DueBadge iso={task.dueDate} />
          </div>
        </div>
      </div>
    </div>
  );
};

/* ══════════════════════════════════════════════════════════════════════════
 * 8. VUES
 * ════════════════════════════════════════════════════════════════════════ */

/* ── Today ───────────────────────────────────────────────────────────── */

const TodayView = ({
  tasks,
  projects,
  onOpen,
  onToggleDone,
}: {
  tasks: Task[];
  projects: Project[];
  onOpen: (t: Task) => void;
  onToggleDone: (t: Task) => void;
}) => {
  const t = todayISO();
  // « Aujourd'hui » = dû aujourd'hui ou avant (overdue inclus) + en cours, tous projets.
  const list = useMemo(() => {
    return tasks
      .filter((task) => {
        if (task.status === 'done') return false;
        if (task.status === 'doing') return true;
        if (task.dueDate && task.dueDate <= t) return true;
        if (task.priority === 'urgent' && task.status !== 'waiting') return true;
        return false;
      })
      .sort((a, b) => {
        // Overdue d'abord, puis priorité, puis titre
        const ao = a.dueDate && a.dueDate < t ? 0 : 1;
        const bo = b.dueDate && b.dueDate < t ? 0 : 1;
        if (ao !== bo) return ao - bo;
        const pd = PRIORITY_META[a.priority].weight - PRIORITY_META[b.priority].weight;
        if (pd !== 0) return pd;
        return a.title.localeCompare(b.title);
      });
  }, [tasks, t]);

  const overdue = list.filter((x) => x.dueDate && x.dueDate < t);
  const today = list.filter((x) => x.dueDate === t || (!x.dueDate && x.priority === 'urgent'));
  const doing = list.filter((x) => x.status === 'doing' && !overdue.includes(x) && !today.includes(x));

  const Section = ({ title, items, tint }: { title: string; items: Task[]; tint: string }) =>
    items.length === 0 ? null : (
      <div className="mb-6">
        <h3 className={cx('text-xs uppercase tracking-wider mb-2', tint)}>
          {title} <span className="text-[var(--fg-muted)]">· {items.length}</span>
        </h3>
        <div className="space-y-2">
          {items.map((t) => (
            <TaskCard
              key={t.id}
              task={t}
              project={projects.find((p) => p.id === t.projectId)}
              onOpen={() => onOpen(t)}
              onToggleDone={() => onToggleDone(t)}
            />
          ))}
        </div>
      </div>
    );

  return (
    <div className="p-6 max-w-3xl mx-auto">
      {list.length === 0 && (
        <div className="text-center py-20 text-[var(--fg-muted)]">
          <div className="text-4xl mb-2">☀</div>
          <p>Rien d'urgent aujourd'hui — respire.</p>
        </div>
      )}
      <Section title="⏰ En retard" items={overdue} tint="text-rose-400" />
      <Section title="Aujourd'hui" items={today} tint="text-orange-400" />
      <Section title="En cours" items={doing} tint="text-polaria-gold" />
    </div>
  );
};

/* ── Kanban (avec drag & drop) ───────────────────────────────────────── */

interface KanbanViewProps {
  tasks: Task[];
  projects: Project[];
  onOpen: (t: Task) => void;
  onToggleDone: (t: Task) => void;
  onChangeStatus: (id: string, s: Status) => void;
  filterProjectId?: string;
}

const KanbanColumn = ({
  status,
  tasks,
  projects,
  onOpen,
  onToggleDone,
}: {
  status: Status;
  tasks: Task[];
  projects: Project[];
  onOpen: (t: Task) => void;
  onToggleDone: (t: Task) => void;
}) => {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const color =
    status === 'todo'
      ? 'text-slate-400'
      : status === 'doing'
      ? 'text-polaria-gold'
      : status === 'waiting'
      ? 'text-amber-400'
      : 'text-emerald-400';

  return (
    <div
      ref={setNodeRef}
      className={cx(
        'flex-1 min-w-[260px] max-w-sm flex flex-col rounded-xl border transition',
        isOver
          ? 'border-polaria-gold/60 bg-polaria-gold/5'
          : 'border-[var(--border)] bg-[var(--bg-muted)]/30',
      )}
    >
      <div className="px-3 py-2 flex items-center gap-2 border-b border-[var(--border)]">
        <span className={cx('text-xs font-semibold uppercase tracking-wider', color)}>
          {STATUS_LABELS[status]}
        </span>
        <span className="text-xs text-[var(--fg-muted)]">· {tasks.length}</span>
        {status === 'waiting' && tasks.length > 0 && (
          <span className="text-[10px] text-amber-400/70 ml-auto">⏳ à débloquer</span>
        )}
      </div>
      <div className="p-2 space-y-2 overflow-y-auto nice-scroll flex-1">
        {tasks.map((t) => (
          <TaskCard
            key={t.id}
            task={t}
            project={projects.find((p) => p.id === t.projectId)}
            draggable
            onOpen={() => onOpen(t)}
            onToggleDone={() => onToggleDone(t)}
          />
        ))}
        {tasks.length === 0 && (
          <div className="text-xs text-[var(--fg-muted)] text-center py-8">—</div>
        )}
      </div>
    </div>
  );
};

const KanbanView = ({ tasks, projects, onOpen, onToggleDone, onChangeStatus }: KanbanViewProps) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const byStatus = useMemo(() => {
    const groups: Record<Status, Task[]> = { todo: [], doing: [], waiting: [], done: [] };
    for (const t of tasks) groups[t.status].push(t);
    // Tri : priorité puis échéance
    for (const s of STATUSES) {
      groups[s].sort((a, b) => {
        const pd = PRIORITY_META[a.priority].weight - PRIORITY_META[b.priority].weight;
        if (pd !== 0) return pd;
        const ad = a.dueDate ?? '9999';
        const bd = b.dueDate ?? '9999';
        return ad.localeCompare(bd);
      });
    }
    return groups;
  }, [tasks]);

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    const id = String(e.active.id);
    const over = e.over?.id;
    if (!over) return;
    if (STATUSES.includes(over as Status)) {
      onChangeStatus(id, over as Status);
    }
  };

  const activeTask = activeId ? tasks.find((t) => t.id === activeId) : null;

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="p-4 flex gap-3 overflow-x-auto nice-scroll h-full">
        {STATUSES.map((s) => (
          <KanbanColumn
            key={s}
            status={s}
            tasks={byStatus[s]}
            projects={projects}
            onOpen={onOpen}
            onToggleDone={onToggleDone}
          />
        ))}
      </div>
      <DragOverlay>
        {activeTask ? (
          <div className="rotate-2">
            <TaskCard
              task={activeTask}
              project={projects.find((p) => p.id === activeTask.projectId)}
              onOpen={() => {}}
              onToggleDone={() => {}}
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};

/* ── Agenda (semaine) ────────────────────────────────────────────────── */

const AgendaView = ({
  tasks,
  projects,
  onOpen,
  onToggleDone,
  onSchedule,
}: {
  tasks: Task[];
  projects: Project[];
  onOpen: (t: Task) => void;
  onToggleDone: (t: Task) => void;
  onSchedule: (id: string, date: string | undefined) => void;
}) => {
  const [weekOffset, setWeekOffset] = useState(0);
  const weekStart = useMemo(() => {
    const d = startOfWeek(new Date());
    d.setDate(d.getDate() + weekOffset * 7);
    return d;
  }, [weekOffset]);

  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart);
      d.setDate(d.getDate() + i);
      return { iso: toDayISO(d), date: d };
    });
  }, [weekStart]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (t.status === 'done') continue;
      // On affiche par scheduledDate en priorité, sinon par dueDate
      const key = t.scheduledDate ?? t.dueDate;
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(t);
    }
    return map;
  }, [tasks]);

  // Dropzone par jour pour planifier via drag & drop
  const DayDropzone = ({ iso, children }: { iso: string; children: React.ReactNode }) => {
    const { setNodeRef, isOver } = useDroppable({ id: `day-${iso}` });
    return (
      <div
        ref={setNodeRef}
        className={cx(
          'flex-1 min-h-0 overflow-y-auto nice-scroll p-2 space-y-2 transition',
          isOver && 'bg-polaria-gold/5',
        )}
      >
        {children}
      </div>
    );
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const onDragEnd = (e: DragEndEvent) => {
    const id = String(e.active.id);
    const over = e.over?.id;
    if (!over) return;
    const key = String(over);
    if (key.startsWith('day-')) {
      const iso = key.slice(4);
      onSchedule(id, iso);
    } else if (key === 'unschedule') {
      onSchedule(id, undefined);
    }
  };

  const { setNodeRef: unschedRef, isOver: unschedOver } = useDroppable({ id: 'unschedule' });

  const label = weekStart.toLocaleDateString('fr-FR', { month: 'long', day: 'numeric' });
  const labelEnd = new Date(weekStart);
  labelEnd.setDate(labelEnd.getDate() + 6);
  const endLabel = labelEnd.toLocaleDateString('fr-FR', { month: 'long', day: 'numeric' });

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="p-4 flex flex-col h-full">
        <div className="flex items-center gap-3 mb-3">
          <button
            onClick={() => setWeekOffset((w) => w - 1)}
            className="px-2 py-1 text-sm rounded border border-[var(--border)] hover:bg-[var(--bg-muted)]"
          >
            ←
          </button>
          <button
            onClick={() => setWeekOffset(0)}
            className="px-2 py-1 text-sm rounded border border-[var(--border)] hover:bg-[var(--bg-muted)]"
          >
            Cette semaine
          </button>
          <button
            onClick={() => setWeekOffset((w) => w + 1)}
            className="px-2 py-1 text-sm rounded border border-[var(--border)] hover:bg-[var(--bg-muted)]"
          >
            →
          </button>
          <span className="text-sm text-[var(--fg-muted)]">
            {label} → {endLabel}
          </span>
        </div>

        <div className="flex-1 grid grid-cols-7 gap-2 min-h-0">
          {days.map((d, i) => {
            const isToday = d.iso === todayISO();
            const dayTasks = tasksByDay.get(d.iso) ?? [];
            return (
              <div
                key={d.iso}
                className={cx(
                  'flex flex-col border rounded-lg bg-[var(--bg-muted)]/30 min-h-0',
                  isToday ? 'border-polaria-gold/50' : 'border-[var(--border)]',
                )}
              >
                <div className="px-2 py-1.5 border-b border-[var(--border)] flex items-baseline gap-1.5">
                  <span
                    className={cx(
                      'text-xs font-semibold uppercase',
                      isToday ? 'text-polaria-gold' : 'text-[var(--fg)]',
                    )}
                  >
                    {FR_DAYS_SHORT[i]}
                  </span>
                  <span className="text-xs text-[var(--fg-muted)]">{d.date.getDate()}</span>
                </div>
                <DayDropzone iso={d.iso}>
                  {dayTasks.map((t) => (
                    <TaskCard
                      key={t.id}
                      task={t}
                      project={projects.find((p) => p.id === t.projectId)}
                      draggable
                      onOpen={() => onOpen(t)}
                      onToggleDone={() => onToggleDone(t)}
                    />
                  ))}
                  {dayTasks.length === 0 && (
                    <div className="text-[10px] text-[var(--fg-muted)] text-center py-2">—</div>
                  )}
                </DayDropzone>
              </div>
            );
          })}
        </div>

        <div
          ref={unschedRef}
          className={cx(
            'mt-3 p-2 border border-dashed rounded text-xs text-center transition',
            unschedOver
              ? 'border-polaria-gold text-polaria-gold bg-polaria-gold/5'
              : 'border-[var(--border)] text-[var(--fg-muted)]',
          )}
        >
          Glisser ici pour déplanifier
        </div>
      </div>
    </DndContext>
  );
};

/* ── Stats ───────────────────────────────────────────────────────────── */

const StatsView = ({ tasks, projects }: { tasks: Task[]; projects: Project[] }) => {
  const weekStartISO = toDayISO(startOfWeek(new Date()));
  const completedThisWeek = tasks.filter(
    (t) => t.status === 'done' && t.completedAt && toDayISO(new Date(t.completedAt)) >= weekStartISO,
  );

  const byType = useMemo(() => {
    const m = new Map<TaskType, number>();
    for (const t of completedThisWeek) m.set(t.type, (m.get(t.type) ?? 0) + 1);
    return m;
  }, [completedThisWeek]);

  const maxType = Math.max(1, ...Array.from(byType.values()));

  const activity = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tasks) {
      if (t.status === 'done') continue;
      m.set(t.projectId, (m.get(t.projectId) ?? 0) + 1);
    }
    return Array.from(m.entries())
      .map(([id, n]) => ({ project: projects.find((p) => p.id === id), n }))
      .filter((x) => x.project)
      .sort((a, b) => b.n - a.n);
  }, [tasks, projects]);

  const open = tasks.filter((t) => t.status !== 'done').length;
  const waiting = tasks.filter((t) => t.status === 'waiting').length;
  const overdue = tasks.filter((t) => t.status !== 'done' && t.dueDate && t.dueDate < todayISO()).length;

  const Kpi = ({ label, value, tint }: { label: string; value: number | string; tint?: string }) => (
    <div className="bg-[var(--bg-elev)] border border-[var(--border)] rounded-lg p-4">
      <div className={cx('text-3xl font-semibold', tint)}>{value}</div>
      <div className="text-xs text-[var(--fg-muted)] mt-1">{label}</div>
    </div>
  );

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Terminées cette semaine" value={completedThisWeek.length} tint="text-emerald-400" />
        <Kpi label="Ouvertes" value={open} />
        <Kpi label="En attente" value={waiting} tint="text-amber-400" />
        <Kpi label="En retard" value={overdue} tint="text-rose-400" />
      </div>

      <section>
        <h3 className="text-xs uppercase tracking-wider text-[var(--fg-muted)] mb-3">
          Répartition par type (cette semaine)
        </h3>
        <div className="bg-[var(--bg-elev)] border border-[var(--border)] rounded-lg p-4 space-y-2">
          {(Object.keys(TYPE_META) as TaskType[]).map((t) => {
            const n = byType.get(t) ?? 0;
            const pct = (n / maxType) * 100;
            return (
              <div key={t} className="flex items-center gap-3 text-sm">
                <div className="w-28 flex items-center gap-1.5">
                  <span>{TYPE_META[t].icon}</span>
                  <span>{TYPE_META[t].label}</span>
                </div>
                <div className="flex-1 h-2 bg-[var(--bg-muted)] rounded overflow-hidden">
                  <div
                    className="h-full bg-polaria-gold/70 transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="w-8 text-right text-[var(--fg-muted)]">{n}</div>
              </div>
            );
          })}
          {completedThisWeek.length === 0 && (
            <p className="text-xs text-[var(--fg-muted)]">Aucune tâche complétée cette semaine.</p>
          )}
        </div>
      </section>

      <section>
        <h3 className="text-xs uppercase tracking-wider text-[var(--fg-muted)] mb-3">
          Projets les plus actifs
        </h3>
        <div className="bg-[var(--bg-elev)] border border-[var(--border)] rounded-lg p-4 space-y-2">
          {activity.length === 0 && (
            <p className="text-xs text-[var(--fg-muted)]">Aucun projet actif.</p>
          )}
          {activity.slice(0, 8).map(({ project, n }) => (
            <div key={project!.id} className="flex items-center gap-3 text-sm">
              <div className="w-40">
                <ProjectChip project={project!} />
              </div>
              <div className="flex-1 h-2 bg-[var(--bg-muted)] rounded overflow-hidden">
                <div
                  className={cx('h-full', PROJECT_COLORS[project!.color]?.dot ?? 'bg-slate-400')}
                  style={{ width: `${Math.min(100, n * 12)}%` }}
                />
              </div>
              <div className="w-8 text-right text-[var(--fg-muted)]">{n}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

/* ══════════════════════════════════════════════════════════════════════════
 * 9. TASK EDITOR — modale
 * ════════════════════════════════════════════════════════════════════════ */

interface TaskEditorProps {
  task: Task;
  projects: Project[];
  onClose: () => void;
  onSave: (patch: Partial<Task>) => void;
  onDelete: () => void;
}

const TaskEditor = ({ task, projects, onClose, onSave, onDelete }: TaskEditorProps) => {
  const [draft, setDraft] = useState<Task>(task);

  // Synchronise si la tâche externe change (rare mais sécurisant)
  useEffect(() => setDraft(task), [task.id]);

  const save = () => {
    onSave({
      title: draft.title.trim(),
      notes: draft.notes?.trim() || undefined,
      projectId: draft.projectId,
      type: draft.type,
      priority: draft.priority,
      status: draft.status,
      dueDate: draft.dueDate || undefined,
      scheduledDate: draft.scheduledDate || undefined,
    });
    onClose();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') save();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4 animate-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[var(--bg-elev)] border border-[var(--border)] rounded-xl shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKey}
      >
        <div className="p-4 border-b border-[var(--border)] flex items-center gap-2">
          <span className="text-xs text-[var(--fg-muted)]">Tâche</span>
          <div className="flex-1" />
          <button
            onClick={() => {
              if (confirm('Supprimer cette tâche ?')) {
                onDelete();
                onClose();
              }
            }}
            className="text-xs text-[var(--fg-muted)] hover:text-rose-400"
          >
            Supprimer
          </button>
        </div>

        <div className="p-4 space-y-3">
          <input
            autoFocus
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            placeholder="Titre"
            className="w-full bg-transparent text-base font-medium outline-none"
          />
          <textarea
            value={draft.notes ?? ''}
            onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            placeholder="Notes, contexte, liens…"
            rows={3}
            className="w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1.5 text-sm outline-none"
          />

          <div className="grid grid-cols-2 gap-3">
            <Field label="Projet">
              <select
                value={draft.projectId}
                onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}
                className="w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 text-sm"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Type">
              <select
                value={draft.type}
                onChange={(e) => setDraft({ ...draft, type: e.target.value as TaskType })}
                className="w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 text-sm"
              >
                {(Object.keys(TYPE_META) as TaskType[]).map((t) => (
                  <option key={t} value={t}>
                    {TYPE_META[t].icon} {TYPE_META[t].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priorité">
              <select
                value={draft.priority}
                onChange={(e) => setDraft({ ...draft, priority: e.target.value as Priority })}
                className="w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 text-sm"
              >
                {(Object.keys(PRIORITY_META) as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_META[p].dot} {PRIORITY_META[p].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Statut">
              <select
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as Status })}
                className="w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 text-sm"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Échéance">
              <input
                type="date"
                value={draft.dueDate ?? ''}
                onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                className="w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 text-sm"
              />
            </Field>
            <Field label="Planifiée le">
              <input
                type="date"
                value={draft.scheduledDate ?? ''}
                onChange={(e) => setDraft({ ...draft, scheduledDate: e.target.value })}
                className="w-full bg-[var(--bg)] border border-[var(--border)] rounded px-2 py-1 text-sm"
              />
            </Field>
          </div>
        </div>

        <div className="p-3 border-t border-[var(--border)] flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-sm rounded hover:bg-[var(--bg-muted)]"
          >
            Annuler
          </button>
          <button
            onClick={save}
            className="px-3 py-1.5 text-sm rounded bg-polaria-gold text-polaria-navy-deep font-medium hover:brightness-110"
          >
            Enregistrer <span className="opacity-60 text-xs">⌘↵</span>
          </button>
        </div>
      </div>
    </div>
  );
};

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block">
    <div className="text-[10px] uppercase tracking-wider text-[var(--fg-muted)] mb-1">{label}</div>
    {children}
  </label>
);

/* ══════════════════════════════════════════════════════════════════════════
 * 10. COMMAND PALETTE (Ctrl+K) — recherche fuzzy
 * ════════════════════════════════════════════════════════════════════════ */

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  tasks: Task[];
  projects: Project[];
  onPick: (t: Task) => void;
}

/** Match fuzzy tout simple : chaque caractère de `q` doit apparaître dans l'ordre. */
const fuzzyScore = (q: string, text: string): number => {
  if (!q) return 0;
  const qn = normalize(q);
  const tn = normalize(text);
  let i = 0;
  let score = 0;
  let lastIdx = -1;
  for (const c of qn) {
    const idx = tn.indexOf(c, lastIdx + 1);
    if (idx === -1) return -1;
    score += idx - lastIdx;
    lastIdx = idx;
    i++;
  }
  // plus petit = mieux ; on inverse pour que « plus grand = mieux » côté caller
  return 1000 - score - i;
};

const CommandPalette = ({ open, onClose, tasks, projects, onPick }: CommandPaletteProps) => {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const results = useMemo(() => {
    if (!q) return tasks.slice(0, 20);
    const scored = tasks
      .map((t) => {
        const project = projects.find((p) => p.id === t.projectId);
        const text = `${t.title} ${project?.name ?? ''} ${t.notes ?? ''}`;
        return { task: t, score: fuzzyScore(q, text) };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score);
    return scored.slice(0, 20).map((x) => x.task);
  }, [q, tasks, projects]);

  if (!open) return null;

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[idx]) {
        onPick(results[idx]);
        onClose();
      }
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-start justify-center p-4 pt-[15vh] animate-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[var(--bg-elev)] border border-[var(--border)] rounded-xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={q}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            setQ(e.target.value);
            setIdx(0);
          }}
          onKeyDown={onKey}
          placeholder="Rechercher une tâche…"
          className="w-full px-4 py-3 bg-transparent outline-none text-sm border-b border-[var(--border)]"
        />
        <div className="max-h-[50vh] overflow-y-auto nice-scroll">
          {results.map((t, i) => {
            const p = projects.find((x) => x.id === t.projectId);
            return (
              <button
                key={t.id}
                onMouseEnter={() => setIdx(i)}
                onClick={() => {
                  onPick(t);
                  onClose();
                }}
                className={cx(
                  'w-full text-left px-4 py-2 flex items-center gap-2 text-sm border-b border-[var(--border)]/50',
                  i === idx ? 'bg-polaria-gold/10' : 'hover:bg-[var(--bg-muted)]',
                )}
              >
                <span>{PRIORITY_META[t.priority].dot}</span>
                <span
                  className={cx(
                    'flex-1 truncate',
                    t.status === 'done' && 'line-through text-[var(--fg-muted)]',
                  )}
                >
                  {t.title}
                </span>
                {p && <ProjectDot color={p.color} />}
                <span className="text-[10px] text-[var(--fg-muted)]">{STATUS_LABELS[t.status]}</span>
              </button>
            );
          })}
          {results.length === 0 && (
            <div className="px-4 py-6 text-center text-sm text-[var(--fg-muted)]">
              Aucun résultat.
            </div>
          )}
        </div>
        <div className="px-4 py-2 text-[10px] text-[var(--fg-muted)] flex gap-3 border-t border-[var(--border)]">
          <span>↑↓ naviguer</span>
          <span>↵ ouvrir</span>
          <span>Esc fermer</span>
        </div>
      </div>
    </div>
  );
};

/* ══════════════════════════════════════════════════════════════════════════
 * 11. APP — racine
 * ════════════════════════════════════════════════════════════════════════ */

export default function App() {
  const store = useTaskStore();
  const [view, setView] = useState<View>('today');
  const [filterType, setFilterType] = useState<TaskType | 'all'>('all');
  const [filterPriority, setFilterPriority] = useState<Priority | 'all'>('all');
  const [editing, setEditing] = useState<Task | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    loadState<'dark' | 'light'>(THEME_KEY, 'dark'),
  );
  const quickRef = useRef<HTMLInputElement>(null);

  // Thème : bascule la classe `dark` sur <html>.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveState(THEME_KEY, theme);
  }, [theme]);

  // Raccourcis clavier globaux.
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (!typing && e.key === '/') {
        e.preventDefault();
        quickRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        quickRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // ── Filtrage des tâches selon la vue active + filtres ──────────────────
  const isProjectView = typeof view === 'object';
  const activeProjectId = isProjectView ? (view as { projectId: string }).projectId : undefined;

  const filteredTasks = useMemo(() => {
    return store.tasks.filter((t) => {
      if (activeProjectId && t.projectId !== activeProjectId) return false;
      if (filterType !== 'all' && t.type !== filterType) return false;
      if (filterPriority !== 'all' && t.priority !== filterPriority) return false;
      return true;
    });
  }, [store.tasks, activeProjectId, filterType, filterPriority]);

  // ── Actions ─────────────────────────────────────────────────────────────
  const handleQuickAdd = (parsed: ParsedQuick) => {
    store.addTask({
      title: parsed.title,
      projectId: parsed.projectId ?? activeProjectId ?? store.projects[0].id,
      priority: parsed.priority,
      type: parsed.type,
      dueDate: parsed.dueDate,
    });
  };

  const toggleDone = (t: Task) =>
    store.updateTask(t.id, { status: t.status === 'done' ? 'todo' : 'done' });

  /**
   * Export markdown des tâches complétées cette semaine — destiné au compte-
   * rendu hebdo à Cyril. Copié dans le presse-papier et téléchargé en .md.
   */
  const handleExport = () => {
    const weekStartISO = toDayISO(startOfWeek(new Date()));
    const completed = store.tasks.filter(
      (t) => t.status === 'done' && t.completedAt && toDayISO(new Date(t.completedAt)) >= weekStartISO,
    );
    const byProject = new Map<string, Task[]>();
    for (const t of completed) {
      if (!byProject.has(t.projectId)) byProject.set(t.projectId, []);
      byProject.get(t.projectId)!.push(t);
    }
    const weekLabel = new Date(weekStartISO).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
    });
    let md = `# Compte-rendu hebdo — semaine du ${weekLabel}\n\n`;
    if (byProject.size === 0) {
      md += '_Aucune tâche complétée cette semaine._\n';
    } else {
      for (const [pid, items] of byProject) {
        const p = store.projectById(pid);
        md += `## ${p?.name ?? 'Sans projet'}\n\n`;
        for (const t of items) {
          md += `- ${TYPE_META[t.type].icon} ${t.title}\n`;
        }
        md += '\n';
      }
    }
    // Copie + download
    navigator.clipboard?.writeText(md).catch(() => {});
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cr-hebdo-${weekStartISO}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Titre/sous-titre du header en fonction de la vue ───────────────────
  const [title, subtitle] = useMemo<[string, string]>(() => {
    if (view === 'today') return ["Aujourd'hui", 'Priorités et tâches dues'];
    if (view === 'kanban') return ['Kanban', 'Toutes les tâches par statut'];
    if (view === 'agenda') return ['Agenda', 'Vue hebdomadaire'];
    if (view === 'stats') return ['Statistiques', 'Rétrospective & activité'];
    const p = store.projectById(activeProjectId!);
    return [p?.name ?? 'Projet', `${filteredTasks.length} tâches`];
  }, [view, store.projects, activeProjectId, filteredTasks.length]);

  // ── Vue principale ─────────────────────────────────────────────────────
  const renderView = () => {
    if (view === 'today') {
      return (
        <TodayView
          tasks={filteredTasks}
          projects={store.projects}
          onOpen={(t) => setEditing(t)}
          onToggleDone={toggleDone}
        />
      );
    }
    if (view === 'agenda') {
      return (
        <AgendaView
          tasks={filteredTasks}
          projects={store.projects}
          onOpen={(t) => setEditing(t)}
          onToggleDone={toggleDone}
          onSchedule={(id, date) => store.updateTask(id, { scheduledDate: date })}
        />
      );
    }
    if (view === 'stats') {
      return <StatsView tasks={store.tasks} projects={store.projects} />;
    }
    // kanban ou projet
    return (
      <KanbanView
        tasks={filteredTasks}
        projects={store.projects}
        onOpen={(t) => setEditing(t)}
        onToggleDone={toggleDone}
        onChangeStatus={(id, s) => store.updateTask(id, { status: s })}
        filterProjectId={activeProjectId}
      />
    );
  };

  return (
    <div className="h-full flex">
      <Sidebar
        projects={store.projects}
        tasks={store.tasks}
        view={view}
        onSelect={setView}
        onAddProject={store.addProject}
        onRemoveProject={store.removeProject}
      />
      <main className="flex-1 flex flex-col min-w-0">
        <Header
          title={title}
          subtitle={subtitle}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onOpenSearch={() => setSearchOpen(true)}
          onExport={handleExport}
          filterType={filterType}
          onFilterType={setFilterType}
          filterPriority={filterPriority}
          onFilterPriority={setFilterPriority}
          quickCapture={
            <QuickCapture
              projects={store.projects}
              defaultProjectId={activeProjectId}
              onAdd={handleQuickAdd}
              inputRef={quickRef}
            />
          }
        />
        <div className="flex-1 overflow-hidden">{renderView()}</div>
      </main>

      {editing && (
        <TaskEditor
          task={editing}
          projects={store.projects}
          onClose={() => setEditing(null)}
          onSave={(patch) => store.updateTask(editing.id, patch)}
          onDelete={() => store.removeTask(editing.id)}
        />
      )}

      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        tasks={store.tasks}
        projects={store.projects}
        onPick={(t) => setEditing(t)}
      />
    </div>
  );
}

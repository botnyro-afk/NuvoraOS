import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  rectIntersection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  CloudSun,
  Wind,
  BatteryFull,
  Cpu,
  MemoryStick,
  HardDrive,
  ArrowUpDown,
  Timer,
  Landmark,
  X,
  ArrowLeftRight,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";
import { useT } from "../i18n";
import { sanitizeWidgetConfig, type WidgetConfig } from "../widgetCatalog";

// Re-exported so existing callers keep importing the type from here.
export type { WidgetConfig } from "../widgetCatalog";

interface WidgetDef {
  id: string;
  icon: ComponentType<SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }>;
  color: string;
}

const WIDGET_DEFS: WidgetDef[] = [
  { id: "weather", icon: CloudSun, color: "#60a5fa" },
  { id: "aqi", icon: Wind, color: "#34d399" },
  { id: "battery", icon: BatteryFull, color: "#4ade80" },
  { id: "cpu", icon: Cpu, color: "#f97316" },
  { id: "ram", icon: MemoryStick, color: "#a78bfa" },
  { id: "disk", icon: HardDrive, color: "#38bdf8" },
  { id: "net", icon: ArrowUpDown, color: "#2dd4bf" },
  { id: "uptime", icon: Timer, color: "#facc15" },
  { id: "prayer", icon: Landmark, color: "#a78bfa" },
];

const DEFAULT_CONFIG: WidgetConfig = {
  left: ["weather"],
  right: ["battery"],
};

const MAX_PER_ZONE = 2;

/* ── Draggable pool chip ── */
function PoolChip({ id, onAdd }: { id: string; onAdd: (id: string) => void }) {
  const t = useT();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id });
  const def = WIDGET_DEFS.find((w) => w.id === id);
  if (!def) return null;
  const Icon = def.icon;
  return (
    <div
      ref={setNodeRef}
      className={`widget-pill widget-pill--available ${isDragging ? "dragging" : ""}`}
      title={t("widgets.addTip")}
      {...listeners}
      {...attributes}
      // Dragging is one way to place a widget; a plain click adds it to the
      // first side with room. dnd-kit only starts a drag after 5px of
      // movement, so a click reaches this handler untouched.
      onClick={() => onAdd(id)}
    >
      <Icon size={12} strokeWidth={2} style={{ color: def.color }} />
      <span>{t(`widgets.${def.id}`)}</span>
    </div>
  );
}

/* ── Sortable placed chip ── */
function SortablePlacedChip({
  id,
  idx,
  total,
  canSwap,
  onSwap,
  onRemove,
  onMove,
}: {
  id: string;
  idx: number;
  total: number;
  canSwap: boolean;
  onSwap: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  const t = useT();
  const def = WIDGET_DEFS.find((w) => w.id === id);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? 50 : ("auto" as const),
  };

  if (!def) return null;
  const Icon = def.icon;

  return (
    <div ref={setNodeRef} style={style} className={`widget-pill widget-pill--placed ${isDragging ? "dragging" : ""}`}>
      <div {...attributes} {...listeners} className="widget-pill-drag-handle">
        <Icon size={12} strokeWidth={2} style={{ color: def.color }} />
        <span>{t(`widgets.${def.id}`)}</span>
      </div>
      <div className="widget-pill-btns">
        {idx > 0 && (
          <button className="widget-pill-btn" onClick={() => onMove(id, -1)}>
            <ChevronUp size={9} />
          </button>
        )}
        {idx < total - 1 && (
          <button className="widget-pill-btn" onClick={() => onMove(id, 1)}>
            <ChevronDown size={9} />
          </button>
        )}
        <button
          className="widget-pill-btn"
          title={t("widgets.swap")}
          disabled={!canSwap}
          onClick={() => onSwap(id)}
        >
          <ArrowLeftRight size={9} />
        </button>
        <button className="widget-pill-btn widget-pill-btn--x" title={t("widgets.remove")} onClick={() => onRemove(id)}>
          <X size={10} />
        </button>
      </div>
    </div>
  );
}

/* ── Droppable zone ── */
function DropZone({
  id,
  side,
  items,
  canSwap,
  onSwap,
  onRemove,
  onMove,
}: {
  id: string;
  side: "left" | "right";
  items: string[];
  canSwap: boolean;
  onSwap: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`widget-config-zone ${isOver ? "widget-config-zone--over" : ""}`}
    >
      <span className="widget-config-side">{side === "left" ? t("widgets.left") : t("widgets.right")}</span>
      <div className="widget-config-chips">
        <SortableContext items={items} strategy={horizontalListSortingStrategy}>
          {items.length > 0
            ? items.map((itemId, i) => (
                <SortablePlacedChip
                  key={itemId}
                  id={itemId}
                  idx={i}
                  total={items.length}
                  canSwap={canSwap}
                  onSwap={onSwap}
                  onRemove={onRemove}
                  onMove={onMove}
                />
              ))
            : <span className="widget-config-empty">{t("widgets.drop")}</span>}
        </SortableContext>
      </div>
    </div>
  );
}

/* ── Main component ── */
interface StatusWidgetConfigProps {
  value: WidgetConfig;
  onChange: (config: WidgetConfig) => void;
  hasBattery?: boolean;
}

export function StatusWidgetConfig({ value, onChange, hasBattery = true }: StatusWidgetConfigProps) {
  const t = useT();
  const availableDefs = hasBattery ? WIDGET_DEFS : WIDGET_DEFS.filter((w) => w.id !== "battery");

  const sanitize = (cfg: WidgetConfig | null | undefined): WidgetConfig =>
    sanitizeWidgetConfig(cfg || DEFAULT_CONFIG, !hasBattery);

  const [config, setConfig] = useState<WidgetConfig>(() => sanitize(value || DEFAULT_CONFIG));
  const [activeId, setActiveId] = useState<string | null>(null);
  const draggedFromZone = useRef<"left" | "right" | null>(null);

  useEffect(() => {
    const next = sanitize(value || DEFAULT_CONFIG);
    setConfig(next);
    // Drop unknown/duplicate entries from whatever was stored. Without this the
    // bad value stayed in settings and came back on every open.
    if (value) {
      const current = { left: value.left, right: value.right };
      if (JSON.stringify(next) !== JSON.stringify(current)) onChange(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, hasBattery]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const allPlaced = new Set([...config.left, ...config.right]);
  const pool = availableDefs.filter((w) => !allPlaced.has(w.id)).map((w) => w.id);

  const emit = (next: WidgetConfig) => {
    setConfig(next);
    onChange(next);
  };

  const remove = (id: string) => {
    emit({
      left: config.left.filter((x) => x !== id),
      right: config.right.filter((x) => x !== id),
    });
  };

  const addWidget = (id: string) => {
    if (config.left.includes(id) || config.right.includes(id)) return;
    // Click-to-add needs a predictable destination: left first, then right.
    const target: "left" | "right" | null =
      config.left.length < MAX_PER_ZONE
        ? "left"
        : config.right.length < MAX_PER_ZONE
          ? "right"
          : null;
    if (!target) return;
    emit({ ...config, [target]: [...config[target], id] });
  };

  const swapSide = (id: string) => {
    if (config.left.includes(id)) {
      if (config.right.length >= MAX_PER_ZONE) return;
      emit({ left: config.left.filter((x) => x !== id), right: [...config.right, id] });
    } else {
      if (config.left.length >= MAX_PER_ZONE) return;
      emit({ right: config.right.filter((x) => x !== id), left: [...config.left, id] });
    }
  };

  const moveInSide = (id: string, dir: -1 | 1) => {
    for (const side of ["left", "right"] as const) {
      const arr = config[side];
      const idx = arr.indexOf(id);
      if (idx === -1) continue;
      const swap = idx + dir;
      if (swap < 0 || swap >= arr.length) return;
      emit({ ...config, [side]: arrayMove(arr, idx, swap) });
      return;
    }
  };

  const getZoneOf = (itemId: string): "left" | "right" | "pool" | null => {
    if (config.left.includes(itemId)) return "left";
    if (config.right.includes(itemId)) return "right";
    if (pool.includes(itemId)) return "pool";
    return null;
  };

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const id = event.active.id as string;
    setActiveId(id);
    const zone = getZoneOf(id);
    draggedFromZone.current = zone === "pool" ? null : (zone as "left" | "right" | null);
  }, [config, pool]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      setActiveId(null);
      if (!over) return;

      const itemId = active.id as string;
      const overId = over.id as string;
      const sourceZone = draggedFromZone.current;
      const isPoolItem = pool.includes(itemId);

      // Determine target zone
      let targetZone: "left" | "right" | null = null;
      if (overId === "zone-left" || overId === "zone-right") {
        targetZone = overId === "zone-left" ? "left" : "right";
      } else if (config.left.includes(overId)) {
        targetZone = "left";
      } else if (config.right.includes(overId)) {
        targetZone = "right";
      }

      // Pool item → add to zone
      if (isPoolItem && targetZone) {
        if (config[targetZone].length >= MAX_PER_ZONE) return;
        emit({ ...config, [targetZone]: [...config[targetZone], itemId] });
        return;
      }

      // Zone item → reorder or move
      if (sourceZone && targetZone) {
        if (sourceZone === targetZone) {
          // Reorder within zone
          const arr = config[sourceZone];
          const oldIdx = arr.indexOf(itemId);
          const newIdx = arr.indexOf(overId);
          if (oldIdx !== -1 && newIdx !== -1 && oldIdx !== newIdx) {
            emit({ ...config, [sourceZone]: arrayMove(arr, oldIdx, newIdx) });
          }
        } else {
          // Move between zones
          if (config[targetZone].length >= MAX_PER_ZONE) return;
          const newSource = config[sourceZone].filter((x) => x !== itemId);
          const targetArr = [...config[targetZone]];
          const insertIdx = targetArr.indexOf(overId);
          if (insertIdx >= 0) {
            targetArr.splice(insertIdx, 0, itemId);
          } else {
            targetArr.push(itemId);
          }
          emit({ ...config, [sourceZone]: newSource, [targetZone]: targetArr });
        }
        return;
      }

      // Pool item missed all zones — check pointer overlap for empty zones
      if (isPoolItem && !targetZone && active.rect.current.initial) {
        const rect = active.rect.current.initial;
        const delta = event.delta;
        const cx = rect.left + rect.width / 2 + delta.x;
        const cy = rect.top + rect.height / 2 + delta.y;

        for (const side of ["left", "right"] as const) {
          if (config[side].length >= MAX_PER_ZONE) continue;
          const el = document.getElementById(`zone-${side}`);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) {
            emit({ ...config, [side]: [...config[side], itemId] });
            return;
          }
        }
      }
    },
    [config, pool]
  );

  const activeDef = activeId ? WIDGET_DEFS.find((w) => w.id === activeId) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={rectIntersection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="widget-config">
        <DropZone
          id="zone-left"
          side="left"
          items={config.left}
          canSwap={config.right.length < MAX_PER_ZONE}
          onSwap={swapSide}
          onRemove={remove}
          onMove={moveInSide}
        />
        <DropZone
          id="zone-right"
          side="right"
          items={config.right}
          canSwap={config.left.length < MAX_PER_ZONE}
          onSwap={swapSide}
          onRemove={remove}
          onMove={moveInSide}
        />

        {pool.length > 0 && (
          <div className="widget-config-pool">
            <div className="widget-config-pool-chips">
              {pool.map((id) => (
                <PoolChip key={id} id={id} onAdd={addWidget} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Portalled to <body>: the settings pane can carry a transform (its
          page-transition animation), and a transformed ancestor makes
          `position: fixed` resolve against the pane instead of the viewport.
          That put the drag ghost, and every drop-target measurement dnd-kit
          derives from it, outside the window, so nothing was ever added. */}
      {createPortal(
        <DragOverlay>
          {activeDef ? (
            <div className="widget-pill widget-pill--dragging">
              <activeDef.icon size={12} strokeWidth={2} style={{ color: activeDef.color }} />
              <span>{t(`widgets.${activeDef.id}`)}</span>
            </div>
          ) : null}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  );
}

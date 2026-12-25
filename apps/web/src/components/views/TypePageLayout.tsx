import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useBookPageCountStatus,
  useBulkDeleteItems,
  useCreateSavedView,
  useDeleteSavedView,
  useItems,
  useLookupBookPageCounts,
  useSavedViews,
} from "../../hooks/useItems";
import { DEFAULT_SORT_BY, DEFAULT_SORT_DIRECTION, summarizeSavedViewFilters, matchesSavedViewFilters, sortItems } from "../../lib/saved-views";
import type { ContentTypeId, StatusId } from "../../lib/constants";
import { STATUSES } from "../../lib/constants";
import { getRatingLabel, RATING_VALUES } from "../../lib/ratings";
import type { Item, ItemSortBy, SavedViewFilters, SortDirection } from "../../lib/api";
import { useLabs } from "../../hooks/useLabs";
import { NextToConsume } from "../dashboard/NextToConsume";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ArrowUpDown, Bookmark, ChevronDown, Filter, RefreshCw, Search, X } from "lucide-react";

export interface SelectionProps {
  isSelectionMode: boolean;
  selectedIds: Set<string>;
  toggleSelection: (id: string) => void;
}

interface TypePageLayoutProps {
  contentType: ContentTypeId;
  title: string;
  color: string;
  showStatusFilters?: boolean;
  defaultStatusFilter?: StatusId | "all";
  children: (items: Item[], selectionProps?: { isSelectionMode: boolean; selectedIds: Set<string>; toggleSelection: (id: string) => void }) => React.ReactNode;
}

const STATUS_FILTERS: Array<{ id: StatusId | "all"; label: string }> = [
  { id: "all", label: "All" },
  ...STATUSES.map((s) => ({ id: s.id, label: s.label })),
];

const SORT_OPTIONS: Array<{ id: ItemSortBy; label: string }> = [
  { id: "updatedAt", label: "Updated date" },
  { id: "createdAt", label: "Created date" },
  { id: "finishedAt", label: "Finished date" },
  { id: "rating", label: "Rating" },
  { id: "score", label: "Score" },
  { id: "title", label: "Title" },
  { id: "creator", label: "Creator" },
  { id: "releaseDate", label: "Release date" },
];

const SORT_DIRECTIONS: Array<{ id: SortDirection; label: string }> = [
  { id: "desc", label: "Descending" },
  { id: "asc", label: "Ascending" },
];

function getThemeAccent(typeId: string) {
  switch (typeId) {
    case "book": return "#0ea5e9"; // Sky Blue
    case "movie": return "#f43f5e"; // Rose
    case "tv": return "#8b5cf6"; // Violet
    case "podcast": return "#d946ef"; // Fuchsia
    case "youtube": return "#ef4444"; // Red
    case "article": return "#10b981"; // Emerald
    case "tweet": return "#3b82f6"; // Blue
    default: return "#06b6d4"; // Cyan
  }
}

export function TypePageLayout({ contentType, title, showStatusFilters = true, defaultStatusFilter = "all", children }: TypePageLayoutProps) {
  const accentColor = getThemeAccent(contentType);
  const { labs } = useLabs();
  const queryClient = useQueryClient();
  const previousPageCountCompleted = useRef(0);
  
  const [statusFilter, setStatusFilter] = useState<StatusId | "all">(defaultStatusFilter);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [viewName, setViewName] = useState("");
  const [draftFilters, setDraftFilters] = useState<SavedViewFilters>({});
  const [smartViewsOpen, setSmartViewsOpen] = useState(false);
  const { data: allItems = [], isLoading } = useItems({ content_type: contentType });
  const { data: savedViewsData } = useSavedViews({ scope: "collection", content_type: contentType }, { enabled: labs.smartViews });
  const { mutate: createSavedView, isPending: savingView } = useCreateSavedView();
  const { mutate: deleteSavedView } = useDeleteSavedView();
  const { mutate: bulkDeleteItems, isPending: bulkDeleting } = useBulkDeleteItems();
  const { mutate: lookupBookPageCounts, isPending: pageCountLookupPending } = useLookupBookPageCounts();
  const { data: pageCountStatus, isError: pageCountStatusError } = useBookPageCountStatus(contentType === "book" && allItems.length > 0);

  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  function toggleSelection(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const savedViews = labs.smartViews ? (savedViewsData?.views ?? []) : [];
  const activeView = savedViews.find((view) => view.id === activeViewId) ?? null;
  const activeStatus = activeView ? (activeView.filters.status ?? "all") : statusFilter;
  const effectiveFilters = activeView
    ? activeView.filters
    : {
        ...draftFilters,
        ...(statusFilter === "all" ? {} : { status: statusFilter }),
        contentType,
      };

  const filteredItems = allItems.filter((item) => {
    if (activeStatus !== "all" && item.status !== activeStatus) return false;
    return matchesSavedViewFilters(item, effectiveFilters);
  });
  const visibleItems = sortItems(filteredItems, effectiveFilters);
  const activeSortBy = effectiveFilters.sortBy ?? DEFAULT_SORT_BY;
  const activeSortDirection = effectiveFilters.sortDirection ?? DEFAULT_SORT_DIRECTION;
  const activeSortLabel = SORT_OPTIONS.find((option) => option.id === activeSortBy)?.label ?? "Updated date";
  const activeDirectionLabel = SORT_DIRECTIONS.find((option) => option.id === activeSortDirection)?.label ?? "Descending";
  const missingPageCount = pageCountStatus?.missingCount ?? allItems.filter((item) => item.pageCount == null).length;
  const pageCountWorkRemaining = pageCountStatusError
    ? 0
    : (pageCountStatus?.queuedCount ?? 0) + (pageCountStatus?.processingCount ?? 0);

  useEffect(() => {
    if (contentType !== "book") return;
    const completed = pageCountStatus?.completedCount ?? 0;
    if (completed > previousPageCountCompleted.current) {
      queryClient.invalidateQueries({ queryKey: ["items"] });
    }
    previousPageCountCompleted.current = completed;
  }, [contentType, pageCountStatus?.completedCount, queryClient]);

  const countByStatus = (id: StatusId | "all") =>
    id === "all" ? allItems.length : allItems.filter((i) => i.status === id).length;

  function updateDraftFilters(updates: Partial<SavedViewFilters>) {
    setActiveViewId(null);
    setDraftFilters((prev) => ({ ...(activeView ? effectiveFilters : prev), ...updates }));
  }

  function handleSaveCurrentView() {
    const name = viewName.trim();
    if (!name) return;
    createSavedView(
      { name, scope: "collection", contentType, filters: effectiveFilters },
      { onSuccess: () => setViewName("") }
    );
  }

  return (
    <div className="flex flex-col gap-10 pb-20 w-full" style={{ '--hero-accent': accentColor } as React.CSSProperties}>
      
      {/* ─── RADIANT HERO HEADER ────────────────────────────────────────────── */}
      <div className="group relative w-full overflow-hidden rounded-[2rem] border-0 p-6 shadow-lg ring-1 ring-[hsl(var(--border)_/_0.6)] paper-card !bg-[hsl(var(--background)_/_0.8)] md:p-8">
        <div className="absolute -top-32 -right-10 size-96 bg-[var(--hero-accent)]/15 blur-3xl rounded-full pointer-events-none transition-transform duration-1000 group-hover:scale-110" />
        <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-transparent to-[var(--hero-accent)]/5 pointer-events-none" />

        <div className="relative z-10 flex w-full flex-col gap-5">
          {/* Top Title Row */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
              <h1 className="text-5xl font-extrabold tracking-tight text-foreground drop-shadow-sm md:text-6xl">
                {title}
              </h1>
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="outline" className="bg-[var(--hero-accent)]/10 text-[var(--hero-accent)] border-[var(--hero-accent)]/20 px-3 py-1 text-xs backdrop-blur font-bold tracking-wide uppercase">
                  {allItems.length} Saved
                </Badge>
                <span className="font-mono text-xs text-muted-foreground/80">{visibleItems.length} currently shown</span>
              </div>
            </div>

            {contentType === "book" && missingPageCount > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0 self-end rounded-full uppercase tracking-wide"
                disabled={pageCountLookupPending || pageCountWorkRemaining > 0}
                onClick={() => lookupBookPageCounts(undefined)}
              >
                <RefreshCw data-icon="inline-start" className={cn(pageCountLookupPending && "animate-spin")} />
                {pageCountLookupPending
                  ? "Queuing page counts…"
                  : pageCountWorkRemaining > 0
                    ? `${pageCountWorkRemaining} page-count lookup${pageCountWorkRemaining === 1 ? "" : "s"} pending`
                    : `${missingPageCount} page count${missingPageCount === 1 ? "" : "s"} missing`}
              </Button>
            ) : null}
          </div>

          {/* Status and collection controls */}
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            {showStatusFilters ? <div className="-mx-1 flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto px-1 pb-1 xl:mx-0 xl:flex-wrap xl:overflow-visible xl:px-0 xl:pb-0">
              {STATUS_FILTERS.map((sf) => {
                const count = countByStatus(sf.id);
                const isActive = statusFilter === sf.id && activeViewId === null;
                if (sf.id !== "all" && count === 0 && !isActive) return null;

                return (
                  <button
                    key={sf.id}
                    type="button"
                    onClick={() => { setActiveViewId(null); setStatusFilter(sf.id); }}
                    className={cn(
                      "relative flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition-all duration-300",
                      isActive
                        ? "bg-[var(--hero-accent)]/15 border-[var(--hero-accent)]/40 text-[var(--hero-accent)] shadow-sm"
                        : "bg-[hsl(var(--card)_/_0.4)] border-[hsl(var(--border)_/_0.5)] text-foreground/70 hover:bg-[hsl(var(--card)_/_0.8)] hover:text-foreground backdrop-blur-sm"
                    )}
                  >
                    <span>{sf.label}</span>
                    <span className={cn(
                      "flex items-center justify-center rounded-full px-2 py-0.5 text-[10px]",
                      isActive ? "bg-[var(--hero-accent)] text-white" : "bg-background/80 text-muted-foreground"
                    )}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div> : <div />}

            <div className="flex max-w-full shrink-0 items-center gap-2 overflow-x-auto pb-1 xl:justify-end xl:overflow-visible xl:pb-0">
              {smartViewsOpen && activeViewId === null && (
                 <Badge variant="secondary" className="hidden max-w-48 truncate border-[hsl(var(--border)_/_0.4)] bg-card/70 backdrop-blur 2xl:inline-flex">
                   {summarizeSavedViewFilters(effectiveFilters) || "No filters"}
                 </Badge>
              )}
              <Button
                variant={smartViewsOpen ? "default" : "outline"}
                size="sm"
                className={cn(
                  "shrink-0 rounded-full",
                  smartViewsOpen
                    ? "border-transparent bg-[var(--hero-accent)] text-white"
                    : "border-[hsl(var(--border)_/_0.6)] bg-card/50 backdrop-blur-md hover:bg-[var(--hero-accent)]/10 hover:text-[var(--hero-accent)]"
                )}
                onClick={() => setSmartViewsOpen((c) => !c)}
                aria-expanded={smartViewsOpen}
              >
                <Filter data-icon="inline-start" className="size-4" />
                <span>{smartViewsOpen ? "Close" : "Filters"}</span>
              </Button>
              <Button
                variant={isSelectionMode ? "default" : "outline"}
                size="sm"
                className={cn(
                  "shrink-0 rounded-full",
                  isSelectionMode
                    ? "border-transparent bg-[var(--hero-accent)] text-white"
                    : "border-[hsl(var(--border)_/_0.6)] bg-card/50 backdrop-blur-md hover:bg-[var(--hero-accent)]/10 hover:text-[var(--hero-accent)]"
                )}
                onClick={() => {
                  setIsSelectionMode((prev) => {
                    if (prev) setSelectedIds(new Set());
                    return !prev;
                  });
                }}
              >
                {isSelectionMode ? "Cancel Select" : "Select"}
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 rounded-full bg-card/50 backdrop-blur-md"
                    aria-label={`Sort by ${activeSortLabel}`}
                  >
                    <ArrowUpDown data-icon="inline-start" className="size-4" />
                    <span className="hidden sm:inline">Sort:</span>
                    <span>{activeSortLabel}</span>
                    <ChevronDown data-icon="inline-end" className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Sort by</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={activeSortBy} onValueChange={(value) => updateDraftFilters({ sortBy: value as ItemSortBy })}>
                    {SORT_OPTIONS.map((option) => (
                      <DropdownMenuRadioItem key={option.id} value={option.id}>{option.label}</DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 rounded-full bg-card/50 backdrop-blur-md"
                    aria-label={`Sort direction: ${activeDirectionLabel}`}
                  >
                    <span className="hidden sm:inline">Direction:</span>
                    <span>{activeDirectionLabel}</span>
                    <ChevronDown data-icon="inline-end" className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Direction</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={activeSortDirection} onValueChange={(value) => updateDraftFilters({ sortDirection: value as SortDirection })}>
                    {SORT_DIRECTIONS.map((option) => (
                      <DropdownMenuRadioItem key={option.id} value={option.id}>{option.label}</DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Smart Views Details Dropdown */}
          {smartViewsOpen ? (
            <div className="rounded-3xl border border-[hsl(var(--border)_/_0.5)] bg-[hsl(var(--card)_/_0.6)] backdrop-blur-xl p-6 mt-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] animate-in slide-in-from-top-4 fade-in-0 duration-300 w-full">
              <div className="flex flex-col gap-6">
                
                {/* Saved Views Pills */}
                {labs.smartViews && savedViews.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground mr-2 border-r border-[hsl(var(--border)_/_0.6)] pr-4 py-1">Saved Views</span>
                    <Button variant={activeViewId === null ? "secondary" : "outline"} onClick={() => setActiveViewId(null)} className="h-8 rounded-full text-xs">All items</Button>
                    {savedViews.map((view) => (
                      <div key={view.id} className="flex items-center bg-background/50 rounded-full border border-[hsl(var(--border)_/_0.5)] p-0.5">
                        <button
                          type="button"
                          onClick={() => setActiveViewId((current) => (current === view.id ? null : view.id))}
                          className={`flex items-center gap-1.5 h-7 rounded-full pl-3 pr-2 text-xs font-semibold transition-colors ${activeViewId === view.id ? "bg-[var(--hero-accent)] text-white shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                        >
                          <Bookmark className="size-3" /> {view.name}
                        </button>
                        <button type="button" onClick={() => deleteSavedView(view.id)} className="h-7 w-7 flex items-center justify-center rounded-full text-muted-foreground/60 hover:text-destructive hover:bg-destructive/10 transition-colors">
                          <X className="size-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Filter Form (Only shows if no active saved view is locked in) */}
                {!activeView ? (
                  <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4 bg-background/30 rounded-2xl p-5 border border-[hsl(var(--border)_/_0.4)]">
                    <div className="flex flex-col gap-2">
                      <Label className="text-xs text-muted-foreground">Search</Label>
                      <div className="relative">
                        <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground/60" />
                        <Input value={draftFilters.query ?? ""} onChange={(e) => updateDraftFilters({ query: e.target.value || undefined })} placeholder="Title or creator..." className="pl-9 h-9 bg-card/50 rounded-xl" />
                      </div>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label className="text-xs text-muted-foreground">Min Score</Label>
                      <Input type="number" min="0" value={draftFilters.minScore?.toString() ?? ""} onChange={(e) => updateDraftFilters({ minScore: e.target.value ? Number.parseInt(e.target.value, 10) : undefined })} placeholder="700" className="h-9 bg-card/50 rounded-xl" />
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label className="text-xs text-muted-foreground">Min Rating</Label>
                      <Select value={draftFilters.minRating?.toString() ?? "any"} onValueChange={(value) => updateDraftFilters({ minRating: value === "any" ? undefined : Number(value) })}>
                        <SelectTrigger className="h-9 bg-card/50 rounded-xl"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="any">Any rating</SelectItem>
                          {RATING_VALUES.map((rating) => (
                            <SelectItem key={rating} value={rating.toString()}>{rating}+ — {getRatingLabel(rating)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label className="text-xs text-muted-foreground">Max Duration (m)</Label>
                      <Input type="number" min="0" value={draftFilters.maxDuration?.toString() ?? ""} onChange={(e) => updateDraftFilters({ maxDuration: e.target.value ? Number.parseInt(e.target.value, 10) : undefined })} placeholder="120" className="h-9 bg-card/50 rounded-xl" />
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label className="text-xs text-muted-foreground">Trending</Label>
                      <Button variant={draftFilters.onlyTrending ? "default" : "outline"} onClick={() => updateDraftFilters({ onlyTrending: !draftFilters.onlyTrending || undefined })} className={`h-9 rounded-xl ${draftFilters.onlyTrending ? 'bg-[var(--hero-accent)] text-white' : 'bg-card/50'}`}>
                        {draftFilters.onlyTrending ? "Trending Only" : "Include All"}
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* Save View Action */}
                {labs.smartViews ? (
                  <div className="flex items-center gap-3 bg-[var(--hero-accent)]/5 border border-[var(--hero-accent)]/20 rounded-full p-1.5 md:w-fit">
                    <Input value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder={`Save as new smart view...`} className="border-0 bg-transparent shadow-none focus-visible:ring-0 placeholder:text-foreground/40 w-full md:w-[250px]" />
                    <Button onClick={handleSaveCurrentView} disabled={savingView || !viewName.trim()} className="rounded-full shadow-sm bg-[var(--hero-accent)] hover:bg-[var(--hero-accent)]/90 text-white">
                      {savingView ? "Saving…" : "Save View"}
                    </Button>
                  </div>
                ) : null}

              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* ─── MAIN CONTENT BODY ─── */}
      <div className="flex flex-col gap-12 w-full">
        {!isLoading ? (
          <NextToConsume
            contentType={contentType}
            title={`${title} Next To Consume`}
            description={`Top suggestion scores for your ${title.toLowerCase()} queue.`}
          />
        ) : null}

        <div className="w-full">
          {isLoading ? (
             <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
               {Array.from({length: 12}).map((_, i) => <Skeleton key={i} className="aspect-[2/3] w-full rounded-[1.25rem] bg-card/40" />)}
             </div>
          ) : (
            children(visibleItems, { isSelectionMode, selectedIds, toggleSelection })
          )}
        </div>
      </div>
      
      {isSelectionMode && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] animate-in slide-in-from-bottom-10 fade-in duration-300">
          <div className="flex items-center gap-4 bg-[hsl(var(--card)_/_0.95)] backdrop-blur-xl border border-[hsl(var(--border)_/_0.8)] shadow-[0_20px_50px_-10px_rgba(0,0,0,0.5)] rounded-full px-6 py-3">
            <span className="font-bold text-foreground text-[14px] px-2 drop-shadow-sm">
              {selectedIds.size} {selectedIds.size === 1 ? 'item' : 'items'} selected
            </span>
            <Button 
              variant="destructive" 
              className="bg-red-500 hover:bg-red-600 text-white rounded-full shadow-md h-8 px-4 text-xs font-bold"
              disabled={selectedIds.size === 0 || bulkDeleting}
              onClick={() => {
                if (window.confirm(`Delete ${selectedIds.size} items? This cannot be undone.`)) {
                  bulkDeleteItems(Array.from(selectedIds), {
                    onSuccess: () => {
                      setIsSelectionMode(false);
                      setSelectedIds(new Set());
                    }
                  });
                }
              }}
            >
              {bulkDeleting ? "Deleting..." : "Delete Selected"}
            </Button>
          </div>
        </div>
      )}
      
    </div>
  );
}

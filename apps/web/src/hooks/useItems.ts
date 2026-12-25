import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  ingestApi,
  itemsApi,
  savedViewsApi,
  type CreateItemInput,
  type ImportRowInput,
  type UpdateItemInput,
  type SavedViewFilters,
} from "../lib/api";
import type { ContentTypeId, StatusId } from "../lib/constants";

const QUERY_KEY = "items";
const IMPORT_SOURCES_QUERY_KEY = "import-sources";
const IMPORT_JOBS_QUERY_KEY = "import-jobs";
const SAVED_VIEWS_QUERY_KEY = "saved-views";
const DUPLICATES_QUERY_KEY = "duplicate-groups";
const BOOK_PAGE_COUNTS_QUERY_KEY = "book-page-counts";

// Item changes also affect list previews, recommendations, and duplicate groups.
function invalidateLibrary(client: QueryClient) {
  return Promise.all([
    QUERY_KEY, DUPLICATES_QUERY_KEY, "custom-lists", "item-lists", "ai-next", "reminders",
  ].map((key) => client.invalidateQueries({ queryKey: [key] })));
}

export function useItems(filters?: { status?: StatusId; content_type?: ContentTypeId }) {
  return useQuery({
    queryKey: [QUERY_KEY, filters],
    queryFn: () => itemsApi.list(filters),
  });
}

export function useCreateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateItemInput & { listId?: string }) => itemsApi.create(data),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useImportItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ source, rows, resyncMetadata, listId }: {
      source?: string;
      rows: ImportRowInput[];
      resyncMetadata?: boolean;
      listId?: string;
    }) => source && source !== "csv"
      ? itemsApi.importSource(source, rows, resyncMetadata, listId)
      : itemsApi.importCsv(rows, resyncMetadata, listId),
    onSettled: () => {
      void invalidateLibrary(qc);
      qc.invalidateQueries({ queryKey: [IMPORT_JOBS_QUERY_KEY] });
    },
  });
}

export function useUpdateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...updates }: { id: string } & UpdateItemInput) =>
      itemsApi.update(id, updates),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useResyncTVItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => itemsApi.resyncTV(id),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useDeleteItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => itemsApi.delete(id),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useBulkDeleteItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => itemsApi.bulkDelete(ids),
    onSuccess: () => invalidateLibrary(qc),
  });
}

export function useLookupBookPageCounts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => itemsApi.lookupBookPageCounts(ids),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [BOOK_PAGE_COUNTS_QUERY_KEY] });
      void invalidateLibrary(qc);
    },
  });
}

export function useBookPageCountStatus(enabled = true) {
  return useQuery({
    queryKey: [BOOK_PAGE_COUNTS_QUERY_KEY],
    queryFn: () => itemsApi.bookPageCountStatus(),
    enabled,
    refetchInterval(query) {
      const data = query.state.data;
      return data && data.queuedCount + data.processingCount > 0 ? 2000 : false;
    },
  });
}

export function useMergeItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sourceId, targetId }: { sourceId: string; targetId: string }) => itemsApi.merge(sourceId, targetId),
    onSuccess: () => {
      void invalidateLibrary(qc);
    },
  });
}

export function useIngest() {
  return useMutation({
    mutationFn: (input: { url?: string; query?: string; content_type?: ContentTypeId }) =>
      ingestApi.fetch(input),
  });
}

export function useIngestSearch() {
  return useMutation({
    mutationFn: (input: { query: string; content_type: ContentTypeId }) => ingestApi.search(input),
  });
}

export function useResolveIngestSuggestion() {
  return useMutation({
    mutationFn: (suggestion: Parameters<typeof ingestApi.resolve>[0]) => ingestApi.resolve(suggestion),
  });
}

export function useIngestYouTubePlaylist() {
  return useMutation({
    mutationFn: (input: Parameters<typeof ingestApi.youtubePlaylist>[0]) =>
      ingestApi.youtubePlaylist(input),
  });
}

export function useImportSources() {
  return useQuery({
    queryKey: [IMPORT_SOURCES_QUERY_KEY],
    queryFn: () => itemsApi.listImportSources(),
  });
}

export function useImportJobs() {
  return useQuery({
    queryKey: [IMPORT_JOBS_QUERY_KEY],
    queryFn: () => itemsApi.listImportJobs(),
  });
}

export function useDuplicateGroups() {
  return useQuery({
    queryKey: [DUPLICATES_QUERY_KEY],
    queryFn: () => itemsApi.listDuplicates(),
  });
}

export function useSavedViews(
  filters?: { scope?: "collection" | "dashboard"; content_type?: ContentTypeId },
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: [SAVED_VIEWS_QUERY_KEY, filters],
    queryFn: () => savedViewsApi.list(filters),
    enabled: options?.enabled ?? true,
  });
}

export function useCreateSavedView() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      name: string;
      scope?: "collection" | "dashboard";
      contentType?: ContentTypeId | null;
      filters?: SavedViewFilters;
    }) => savedViewsApi.create(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [SAVED_VIEWS_QUERY_KEY] }),
  });
}

export function useDeleteSavedView() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => savedViewsApi.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: [SAVED_VIEWS_QUERY_KEY] }),
  });
}
